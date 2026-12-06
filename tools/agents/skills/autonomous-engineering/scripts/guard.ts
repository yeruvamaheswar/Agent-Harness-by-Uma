import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Command and path guard (REQ-9). No input names a profile, so every profile gets the same decision (REQ-13).
// It is a text classifier: a guard, not a sealed room. It reads one command string; it runs, expands, and
// resolves nothing. It cannot catch: obfuscation (base64, string building, globs such as `cat .e*`),
// variables and aliases (`$X`, `alias`, shell functions, `git -c alias.*`), indirect reads (`grep -r KEY .`),
// and scripts or programs that do bad things internally (`bash x.sh`, `node -e`, `npm run x`, Makefiles).
// Unknown forms default to allow. The platform controls (controls/controls.json) stay the enforced layer.

export type Decision = 'allow' | 'ask' | 'deny';
export type Level = 'A' | 'B' | 'C';
export type Verdict = { decision: Decision; level: Level; rule: string; reason: string; segment?: string };
export type ControlRule = { id: string; effect: 'deny' | 'ask'; pattern: string; prefix: string; mode: 'word' | 'raw' | 'exact' };
export type ClassifyOptions = { allow?: string[]; controls?: ControlRule[] };

type Hit = Verdict;
const deny = (rule: string, reason: string): Hit => ({ decision: 'deny', level: 'C', rule, reason });
const askC = (rule: string, reason: string): Hit => ({ decision: 'ask', level: 'C', rule, reason });
const askB = (rule: string, reason: string): Hit => ({ decision: 'ask', level: 'B', rule, reason });
const rank = (v: Verdict) => ({ allow: 0, ask: 1, deny: 2 })[v.decision] * 3 + ({ A: 0, B: 1, C: 2 })[v.level];

// ---- shell text to segments ----
type Seg = { words: string[]; outs: string[]; ins: string[]; text: string; pipeIn: boolean };

function closeParen(s: string, from: number) {
  let depth = 1;
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') j++;
    else if (c === "'") { const e = s.indexOf("'", j + 1); if (e < 0) return -1; j = e; }
    else if (c === '"') { j++; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; if (j >= s.length) return -1; }
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return j;
  }
  return -1;
}

// Splits on && || ; | & ( ) and new lines, outside quotes. Collects $( ), <( ), >( ), and backtick bodies as subs.
function split(cmd: string) {
  const segs: Seg[] = [], subs: string[] = [];
  let words: string[] = [], outs: string[] = [], ins: string[] = [], word = '', has = false, redir = '', pipeIn = false, start = 0, unbalanced = false;
  const endWord = () => { if (!has) return; (redir === '>' ? outs : redir === '<' ? ins : words).push(word); redir = ''; word = ''; has = false; };
  const endSeg = (end: number, next: number, pipe: boolean) => {
    endWord(); redir = '';
    if (words.length || outs.length || ins.length) segs.push({ words, outs, ins, text: cmd.slice(start, end).trim(), pipeIn });
    words = []; outs = []; ins = []; pipeIn = pipe; start = next;
  };
  const sub = (from: number) => { const e = closeParen(cmd, from); if (e < 0) { unbalanced = true; subs.push(cmd.slice(from)); return cmd.length; } subs.push(cmd.slice(from, e)); return e; };
  const tick = (from: number) => { const e = cmd.indexOf('`', from); if (e < 0) { unbalanced = true; subs.push(cmd.slice(from)); return cmd.length; } subs.push(cmd.slice(from, e)); return e; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], n = cmd[i + 1];
    if (c === '\\') { if (n !== '\n') { word += n ?? ''; has = true; } i++; continue; }
    if (c === "'") {
      const e = cmd.indexOf("'", i + 1);
      if (e < 0) { unbalanced = true; word += cmd.slice(i + 1); i = cmd.length; } else { word += cmd.slice(i + 1, e); i = e; }
      has = true; continue;
    }
    if (c === '"') {
      let j = i + 1;
      for (; j < cmd.length && cmd[j] !== '"'; j++) {
        if (cmd[j] === '\\' && j + 1 < cmd.length) { word += cmd[++j]; continue; }
        if (cmd[j] === '$' && cmd[j + 1] === '(') { const e = sub(j + 2); word += cmd.slice(j, e + 1); j = e; continue; }
        if (cmd[j] === '`') { const e = tick(j + 1); word += cmd.slice(j, e + 1); j = e; continue; }
        word += cmd[j];
      }
      if (j >= cmd.length) unbalanced = true;
      i = j; has = true; continue;
    }
    if ((c === '$' || c === '<' || c === '>') && n === '(') { const e = sub(i + 2); word += cmd.slice(i, e + 1); i = e; has = true; continue; }
    if (c === '`') { const e = tick(i + 1); word += cmd.slice(i, e + 1); i = e; has = true; continue; }
    if (c === '#' && !has) { const e = cmd.indexOf('\n', i); i = (e < 0 ? cmd.length : e) - 1; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); continue; }
    if (c === '\n' || c === ';' || c === '(' || c === ')') { endSeg(i, i + 1, false); continue; }
    if (c === '&') {
      if (n === '>') { endWord(); redir = '>'; i += cmd[i + 2] === '>' ? 2 : 1; continue; }
      endSeg(i, i + (n === '&' ? 2 : 1), false); if (n === '&') i++; continue;
    }
    if (c === '|') { const two = n === '|' || n === '&'; endSeg(i, i + (two ? 2 : 1), n !== '|'); if (two) i++; continue; }
    if (c === '<' || c === '>') {
      if (has && /^\d+$/.test(word)) { word = ''; has = false; } else endWord();
      if (c === '<' && n === '<') { i += cmd[i + 2] === '<' || cmd[i + 2] === '-' ? 2 : 1; continue; } // heredoc or here-string
      if (c === '>' && (n === '>' || n === '|')) i++;
      if (cmd[i + 1] === '&') { i++; while (/[\d-]/.test(cmd[i + 1] ?? '')) i++; continue; } // fd copy such as 2>&1
      redir = c; continue;
    }
    word += c; has = true;
  }
  endSeg(cmd.length, cmd.length, false);
  return { segs, subs, unbalanced };
}

// ---- word helpers ----
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'fi', 'done', 'esac', 'time']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh']);
const RUNNERS = new Set([...SHELLS, 'python', 'python3', 'node', 'perl', 'ruby', 'php', 'source', '.', 'eval']);
const DOWNLOAD = /\b(curl|wget|aria2c)\b/;
const short = (a: string[], ch: string) => a.some(x => /^-[A-Za-z]+$/.test(x) && x.includes(ch));
const has = (a: string[], ...xs: string[]) => a.some(x => xs.includes(x) || xs.some(y => y.startsWith('--') && x.startsWith(y + '=')));
const positional = (a: string[]) => a.filter(x => !x.startsWith('-'));

// Strips VAR=x prefixes, shell keywords, and wrappers (sudo, env, exec, nohup, nice, timeout, xargs).
function unwrap(words: string[]) {
  const w = words.slice();
  let sudo = false, xargs = false;
  for (let n = 0; w.length && n < 20; n++) {
    const h = w[0], name = basename(h);
    if (KEYWORDS.has(h) || ASSIGN.test(h)) { w.shift(); continue; }
    if (name === 'sudo' || name === 'doas') { sudo = true; w.shift(); while (w[0]?.startsWith('-')) if (/^-[ugCDhpRrTt]$/.test(w.shift()!)) w.shift(); continue; }
    if (['command', 'builtin', 'exec', 'nohup', 'caffeinate'].includes(name)) { w.shift(); while (w[0]?.startsWith('-')) w.shift(); continue; }
    if (name === 'env') { w.shift(); while (w.length && (w[0].startsWith('-') || ASSIGN.test(w[0]))) if (/^-[uCP]$/.test(w.shift()!)) w.shift(); continue; }
    if (name === 'nice' || name === 'timeout' || name === 'stdbuf') {
      w.shift(); while (w[0]?.startsWith('-')) if (/^-[nsk]$/.test(w.shift()!)) w.shift();
      if (name === 'timeout' && /^\d/.test(w[0] ?? '')) w.shift();
      continue;
    }
    if (name === 'xargs') { xargs = true; w.shift(); while (w[0]?.startsWith('-')) if (/^-[IdEnLPs]$/.test(w.shift()!)) w.shift(); continue; }
    break;
  }
  return { w, sudo, xargs };
}

// ---- token rules ----
function secretRef(t: string): string | null {
  for (const m of t.matchAll(/(?:^|[^\w.$-])(\.env[\w.-]*)/g)) if (m[1].toLowerCase() !== '.env.example') return m[1];
  if (/(?:^|[^\w.-])\.ssh(?:\/|$|[^\w.-])/.test(t)) return '~/.ssh';
  const k = /[\w-]\.(pem|key)(?![\w.-])/i.exec(t); if (k) return `*.${k[1]}`;
  if (/(?:^|[^\w])id_(rsa|dsa|ecdsa|ed25519)(?![\w.]*\.pub)/.test(t)) return 'ssh private key';
  return null;
}
function protectedTarget(t: string): string | null {
  const x = t.replace(/^[\w-]*=/, '').toLowerCase(), root = process.env.HARNESS_ROOT;
  if (/(^|\/)\.claude\/settings[^/]*\.json$/.test(x) || /(^|\/)\.claude\/?$/.test(x)) return '.claude/settings*.json';
  if (/(^|\/)\.state(\/|$)/.test(x)) return '.state/';
  if (/^(\.{1,2}\/)*controls(\/|$)/.test(x) || /\/controls\/controls\.json$/.test(x)) return 'controls/';
  if (root && isAbsolute(x) && (x + '/').startsWith(join(root, 'controls').toLowerCase() + '/')) return 'controls/';
  return null;
}
// A word that names a path under .github/workflows/: plain, after `/`, after `=` (--out=PATH), or after a short option (-tPATH).
const ciPath = (t: string) => /(?:^|[/=]|^-[A-Za-z])\.github\/workflows(?:\/|$)/i.test(t.replace(/\\/g, '/'));
// Commands that only read. Naming a workflow file in them is Level A. Every other command that names one is Level B `ci`.
// A Git read with an output option (gitOutputs) is a write.
const READ_ONLY = new Set(['cat', 'less', 'head', 'tail', 'grep', 'rg', 'ls', 'wc', 'diff', 'stat', 'file']);
const GIT_READ_ONLY = new Set(['diff', 'log', 'show', 'status']);
const riskyRmTarget = (t: string) => /^[/~$]/.test(t) || /(^|\/)\.\.(\/|$)/.test(t) || /^(\.\/?|\.\/\*|\*|\.\*|\{\})$/.test(t) || /(^|\/)\.git(\/|$)/.test(t);

const WRITERS = new Set(['rm', 'rmdir', 'mv', 'cp', 'ln', 'touch', 'chmod', 'chown', 'chgrp', 'truncate', 'tee', 'install', 'rsync', 'unlink', 'mkdir', 'dd']);
const DEPS: Record<string, string[]> = {
  npm: ['install', 'i', 'in', 'ins', 'inst', 'add', 'ci', 'update', 'up', 'upgrade', 'uninstall', 'un', 'remove', 'rm', 'r', 'link', 'ln', 'dedupe'],
  pnpm: ['install', 'i', 'add', 'update', 'up', 'upgrade', 'remove', 'rm', 'uninstall', 'un', 'link', 'import'],
  yarn: ['install', 'add', 'upgrade', 'up', 'remove', 'link'], bun: ['install', 'i', 'add', 'a', 'update', 'remove', 'rm', 'link'],
  pip: ['install', 'uninstall', 'download'], pip3: ['install', 'uninstall', 'download'], pipx: ['install', 'inject', 'upgrade'],
  uv: ['add', 'remove', 'sync', 'pip'], poetry: ['add', 'install', 'remove', 'update'], cargo: ['add', 'install', 'update', 'remove'],
  go: ['get', 'install'], gem: ['install', 'update', 'uninstall'], bundle: ['install', 'add', 'update'],
  brew: ['install', 'upgrade', 'uninstall', 'reinstall', 'tap', 'remove', 'rm'], composer: ['require', 'install', 'update', 'remove'],
  deno: ['add', 'install'], apt: ['install', 'remove', 'purge', 'upgrade'], 'apt-get': ['install', 'remove', 'purge', 'upgrade'],
};
const PUBLISH: Record<string, string[]> = {
  npm: ['publish', 'unpublish', 'deprecate', 'dist-tag'], pnpm: ['publish'], yarn: ['publish'], bun: ['publish'],
  cargo: ['publish', 'yank'], twine: ['upload'], gem: ['push', 'yank'], poetry: ['publish'], flit: ['publish'], hatch: ['publish'], uv: ['publish'],
  docker: ['push'], podman: ['push'], vsce: ['publish'], ovsx: ['publish'], mvn: ['deploy'], gradle: ['publish'],
};
const DEPLOY: Record<string, string[]> = {
  netlify: ['deploy'], fly: ['deploy', 'launch'], flyctl: ['deploy', 'launch'], firebase: ['deploy'], wrangler: ['deploy', 'publish'],
  render: ['deploys'], railway: ['up', 'deploy'], supabase: ['deploy', 'push', 'secrets'],
  kubectl: ['apply', 'create', 'delete', 'replace', 'patch', 'rollout', 'scale', 'set', 'edit'], helm: ['install', 'upgrade', 'uninstall', 'rollback', 'delete'],
  terraform: ['apply', 'destroy', 'import'], tofu: ['apply', 'destroy', 'import'], pulumi: ['up', 'update', 'destroy'],
  cdk: ['deploy', 'destroy'], serverless: ['deploy', 'remove'], sls: ['deploy', 'remove'], gcloud: ['deploy'], aws: ['deploy'], az: ['deploy'], eb: ['deploy'],
};
const VERCEL_SAFE = new Set(['dev', 'build', 'logs', 'inspect', 'ls', 'list', 'whoami', 'help']);
const MIGRATE_TOOLS = new Set(['prisma', 'drizzle-kit', 'knex', 'sequelize', 'rails', 'rake', 'alembic', 'dbmate', 'goose', 'migrate', 'supabase', 'typeorm', 'flyway', 'atlas']);
const DB_DESTROY = new Set(['reset', 'drop', 'db:drop', 'db:reset', 'db:schema:load', 'migrate:fresh', 'migrate:reset']);
const SYSTEM = new Set(['dd', 'shred', 'fdisk', 'diskutil', 'shutdown', 'reboot', 'halt']);
const GH: Record<string, string[]> = {
  pr: ['create', 'merge', 'close', 'reopen', 'edit', 'review', 'ready', 'comment', 'lock', 'unlock'],
  release: ['create', 'delete', 'edit', 'upload', 'delete-asset'], repo: ['create', 'delete', 'edit', 'rename', 'archive', 'fork', 'sync'],
  workflow: ['run', 'enable', 'disable'], run: ['rerun', 'cancel', 'delete'], issue: ['create', 'close', 'reopen', 'edit', 'comment', 'delete', 'transfer'],
  secret: ['set', 'delete'], variable: ['set', 'delete'],
};
const SQL = /\b(drop\s+(table|database|schema|view|index|user|role|owned)\b|truncate\s+(table\s+)?["`\w]|delete\s+from\b|alter\s+table\b[^;]*\bdrop\b|dropdb\b|flushall\b|flushdb\b)/i;

// Index of the Git subcommand, after global options such as -C DIR and -c KEY=VALUE.
function gitSubIndex(a: string[], hit?: (h: Hit) => void) {
  let i = 0;
  while (i < a.length && a[i].startsWith('-')) {
    if (hit && /^core\.hookspath=/i.test(a[i + 1] ?? '') && a[i] === '-c') hit(deny('no-verify', 'disables Git hooks'));
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(a[i])) i++;
    i++;
  }
  return i;
}

// Files that a reading Git command writes: --output=F or --output F (diff, log, show, format-patch), and for
// format-patch -o DIR, -oDIR, or --output-directory DIR (Git also takes an unambiguous prefix, such as --output-dir).
// Options stop at --. --output-indicator-* takes a character, not a file.
function gitOutputs(a: string[]): string[] {
  const i = gitSubIndex(a), sub = a[i], r = a.slice(i + 1), out: string[] = [];
  if (!['diff', 'log', 'show', 'format-patch'].includes(sub)) return out;
  for (let j = 0; j < r.length && r[j] !== '--'; j++) {
    const x = r[j], eq = x.indexOf('='), k = eq < 0 ? x : x.slice(0, eq);
    if (k === '--output' || (sub === 'format-patch' && k.length > '--output-'.length && '--output-directory'.startsWith(k))) out.push(eq < 0 ? r[++j] ?? '' : x.slice(eq + 1));
    else if (sub === 'format-patch' && /^-o/.test(x)) out.push(x === '-o' ? r[++j] ?? '' : x.slice(2));
  }
  return out;
}

function gitRules(a: string[], hit: (h: Hit) => void) {
  const i = gitSubIndex(a, hit);
  const sub = a[i], r = a.slice(i + 1), p = positional(r);
  for (const t of gitOutputs(a)) { const x = protectedTarget(t); if (x) hit(deny('protected-write', `git ${sub} writes ${x}`)); }
  switch (sub) {
    case 'push':
      if (short(r, 'f') || has(r, '--force', '--mirror') || p.some(x => x.startsWith('+'))) return hit(deny('force-push', 'force-push rewrites shared history'));
      return hit(askC('git-push', 'push needs your OK'));
    case 'commit':
      if (short(r, 'n')) hit(deny('no-verify', 'commit -n skips Git hooks'));
      return hit(askC('git-commit', 'commit needs your OK'));
    case 'merge': case 'pull': case 'rebase': case 'cherry-pick': case 'revert': case 'am': case 'filter-branch': case 'filter-repo':
      return hit(askC(`git-${sub}`, `git ${sub} changes history and needs your OK`));
    case 'reset': if (has(r, '--hard', '--merge', '--keep')) hit(askC('git-reset-hard', 'reset --hard discards work')); return;
    case 'clean': if (short(r, 'f') || has(r, '--force')) hit(askC('git-clean', 'clean -f deletes untracked files')); return;
    case 'checkout':
      if (has(r, '-b', '-B', '--orphan')) return hit(askB('branches', 'creates a branch'));
      if (p.length || has(r, '-f', '--force')) hit(askC('git-checkout', 'checkout can discard changes or switch the shared checkout'));
      return;
    case 'switch':
      if (has(r, '--discard-changes', '-f', '--force')) return hit(askC('git-switch', 'switch --discard-changes discards work'));
      if (has(r, '-c', '-C', '--create', '--force-create', '--orphan') || p.length) hit(askB('branches', 'creates or switches a branch'));
      return;
    case 'restore': if (!(has(r, '--staged', '-S') && !has(r, '--worktree', '-W'))) hit(askC('git-restore', 'restore discards changes')); return;
    case 'stash': if (!['list', 'show'].includes(p[0])) hit(askC('git-stash', 'stash moves or drops work in the shared checkout')); return;
    case 'branch':
      if (short(r, 'd') || short(r, 'D') || has(r, '--delete')) return hit(askC('git-branch-delete', 'deletes a branch'));
      if (has(r, '-m', '-M', '-c', '-C', '--move', '--copy')) return hit(askB('branches', 'renames or copies a branch'));
      if (has(r, '-l', '--list', '-a', '--all', '-r', '--remotes', '--show-current', '--contains', '--merged', '--no-merged', '--points-at')) return;
      if (p.length) hit(askB('branches', 'creates a branch'));
      return;
    case 'worktree':
      if (p[0] === 'add') return hit(askB('worktrees', 'adds a worktree'));
      if (['remove', 'prune', 'move'].includes(p[0])) hit(askC('git-worktree', `worktree ${p[0]} can drop work`));
      return;
    case 'tag':
      if (short(r, 'd') || has(r, '--delete') || (p.length && !has(r, '-l', '--list', '-n'))) hit(askC('git-tag', 'tags are release actions'));
      return;
    case 'config': if (p[0]?.toLowerCase() === 'core.hookspath' && p.length > 1) hit(deny('no-verify', 'disables Git hooks')); return;
    case 'rm': case 'mv': for (const t of p) { const x = protectedTarget(t); if (x) hit(deny('protected-write', `writes ${x}`)); } return;
  }
}

type Ctx = { depth: number; hit: (h: Hit) => void; controls: ControlRule[]; xargs?: boolean };

function classifyWords(words: string[], ctx: Ctx, outs: string[] = [], ins: string[] = []) {
  const { hit } = ctx;
  for (const t of [...words, ...outs, ...ins]) {
    const s = secretRef(t);
    if (s) hit(deny('secret-read', `touches a secret file (${s})`));
    if (t === '--no-verify') hit(deny('no-verify', '--no-verify skips hooks'));
  }
  for (const t of outs) {
    const x = protectedTarget(t);
    if (x) hit(deny('protected-write', `writes ${x}`));
    if (ciPath(t)) hit(askB('ci', 'redirects output into .github/workflows/'));
  }
  const u = unwrap(words), w = u.w, xargs = u.xargs || !!ctx.xargs;
  if (u.sudo) hit(askC('sudo', 'sudo runs as another user'));
  if (!w.length) return;
  const h = w[0], name = basename(h), a = w.slice(1), p = positional(a);
  // A reading Git command with an output option writes a file, so it is not read-only.
  const readOnly = READ_ONLY.has(name) || (name === 'git' && GIT_READ_ONLY.has(a[gitSubIndex(a)]) && !gitOutputs(a).length);
  if (!readOnly && w.some(ciPath)) hit(askB('ci', `${name} names a path under .github/workflows/`));
  if (h.startsWith('$') || h.startsWith('`')) {
    return hit(DOWNLOAD.test(h) ? askC('download-to-shell', 'runs downloaded code') : askC('dynamic-command', 'the command name is computed at run time'));
  }
  if (RUNNERS.has(name) && a.some(x => /^(<\(|\$\(|`)/.test(x) && DOWNLOAD.test(x))) hit(askC('download-to-shell', 'runs downloaded code'));
  if (SHELLS.has(name)) {
    const ci = a.findIndex(x => /^-[A-Za-z]*c[A-Za-z]*$/.test(x));
    if (ci >= 0 && a[ci + 1] !== undefined) walk(a[ci + 1], { ...ctx, depth: ctx.depth + 1, xargs: false });
    return;
  }
  if (name === 'eval') return walk(a.join(' '), { ...ctx, depth: ctx.depth + 1, xargs: false });

  // Launchers: npx, bunx, npm|pnpm|yarn|bun exec|dlx|x. Classify the inner command too.
  const launch = name === 'npx' || name === 'bunx' ? 0 : ['npm', 'pnpm', 'yarn', 'bun'].includes(name) && ['exec', 'dlx', 'x'].includes(a[0]) ? 1 : -1;
  if (launch >= 0) {
    const rest = a.slice(launch);
    if (has(rest, '-y', '--yes', '-p', '--package') || a[0] === 'dlx') hit(askB('deps', 'may download and run a package'));
    const inner: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (!inner.length && rest[i].startsWith('-')) { if (rest[i] === '-p' || rest[i] === '--package') i++; continue; }
      inner.push(rest[i]);
    }
    return classifyWords(inner, { ...ctx, xargs });
  }
  if (name === 'git') gitRules(a, hit);
  if (name === 'gh') {
    const subs = GH[p[0]];
    if (subs?.includes(p[1])) hit(askC('pr-or-release', `gh ${p[0]} ${p[1]} acts on GitHub`));
    if (p[0] === 'api' && (a.some(x => /^(-X|--method)$/.test(x)) || has(a, '-f', '-F', '--field', '--raw-field', '--input'))) hit(askC('pr-or-release', 'gh api can change GitHub'));
  }
  if (name === 'rm') {
    const targets = positional(a), recursive = short(a, 'r') || short(a, 'R') || has(a, '--recursive');
    const bad = targets.find(riskyRmTarget);
    if (xargs) hit(askC('rm-outside', 'rm targets come from input and cannot be checked'));
    else if (bad) hit(askC('rm-outside', `rm ${recursive ? '-r ' : ''}of ${bad}`));
  }
  if (name === 'find') {
    if (a.includes('-delete')) hit(askC('rm-outside', 'find -delete removes files it selects at run time'));
    for (let i = 0; i < a.length; i++) if (a[i] === '-exec' || a[i] === '-execdir' || a[i] === '-ok') {
      let e = i + 1; while (e < a.length && a[e] !== ';' && a[e] !== '+') e++;
      classifyWords(a.slice(i + 1, e), { ...ctx, xargs: true });
      i = e;
    }
  }
  if (SYSTEM.has(name) || name.startsWith('mkfs')) hit(askC('system', `${name} can destroy data`));

  // Writes to protected paths.
  const inPlace = (name === 'sed' || name === 'gsed' || name === 'perl') && (short(a, 'i') || a.some(x => x.startsWith('--in-place')));
  if (WRITERS.has(name) || inPlace) {
    const targets = ['cp', 'install', 'rsync', 'ln'].includes(name) ? [p.at(-1) ?? '', a.includes('-t') ? a[a.indexOf('-t') + 1] ?? '' : ''] : name === 'dd' ? a.filter(x => x.startsWith('of=')) : a;
    for (const t of targets) { const x = protectedTarget(t); if (x) hit(deny('protected-write', `writes ${x}`)); }
  }

  // Package tools: deps, publish, deploys, scripts.
  const pm = name === 'python' || name === 'python3' ? (a[0] === '-m' ? a[1] : undefined) : name;
  const pa = name === pm ? p : positional(a.slice(2));
  if (pm && DEPS[pm] && (DEPS[pm].includes(pa[0]) || (pm === 'yarn' && !pa.length))) hit(askB('deps', `${pm} ${pa[0] ?? 'install'} changes dependencies`));
  if (PUBLISH[name] && pa.slice(0, 2).some(x => PUBLISH[name].includes(x))) hit(askC('publish', `${name} publishes a package`));
  if (DEPLOY[name] && p.some(x => DEPLOY[name].includes(x))) hit(askC('deploy', `${name} ${p.join(' ')} reaches a live system`));
  if (name === 'vercel' && (a.includes('--prod') || (p.length ? !VERCEL_SAFE.has(p[0]) : !a.some(x => ['--version', '-v', '--help', '-h'].includes(x)))))
    hit(askC('deploy', 'vercel deploys'));
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(name)) {
    const script = p[0] === 'run' || p[0] === 'run-script' ? p[1] : name !== 'npm' ? p[0] : undefined;
    if (script && /(^|[:_-])(deploy|publish|release)([:_-]|$)/.test(script)) hit(askC('deploy', `script ${script} looks like a release step`));
    if (script && /migrat/.test(script)) hit(askB('migrations', `script ${script} runs migrations`));
  }

  // Migrations and destructive database tools.
  const dbTool = MIGRATE_TOOLS.has(name) ? name : (name === 'python' || name === 'python3') && /manage\.py$/.test(a[0] ?? '') ? 'django' : null;
  if (dbTool) {
    const dp = dbTool === 'django' ? p.slice(1) : p;
    if (dp.some(x => DB_DESTROY.has(x)) || (dbTool === 'prisma' && dp[0] === 'migrate' && dp[1] === 'deploy')) hit(askC('destructive-db', `${name} ${dp.join(' ')} can destroy data`));
    else if (dp.some(x => /migrat|^(up|upgrade|downgrade|push)$/.test(x))) hit(askB('migrations', `${name} ${dp.join(' ')} runs a migration`));
  }

  // Harness commands.
  const hi = ['harness', 'npm', 'pnpm', 'yarn', 'bun', 'node', 'npx', 'tsx', 'bunx', 'deno'].includes(name) ? w.findIndex(x => basename(x) === 'harness' || /(^|\/)cli\.(ts|js)$/.test(x)) : -1;
  if (hi >= 0) {
    const rest = w.slice(hi + 1).filter(x => x !== '--');
    if (rest[0] === 'controls') hit(deny('harness-controls', 'harness controls changes the enforced controls'));
    else if (rest.slice(0, 3).some(x => ['publish', 'activate', 'install', 'rollback'].includes(x))) hit(askC('harness-release', `harness ${rest.slice(0, 3).join(' ')} changes the installed harness`));
  }
}

function walk(cmd: string, ctx: Ctx) {
  const { depth, hit, controls } = ctx;
  if (depth > 5) return hit(askC('too-deep', 'nesting is too deep to check'));
  const { segs, subs, unbalanced } = split(cmd);
  if (unbalanced) hit(askC('unparsed', 'unbalanced quotes or brackets'));
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i], tag = (h: Hit) => hit({ ...h, segment: h.segment ?? seg.text });
    const name = basename(unwrap(seg.words).w[0] ?? '');
    if (DOWNLOAD.test(name)) for (let j = i + 1; j < segs.length && segs[j].pipeIn; j++)
      if (RUNNERS.has(basename(unwrap(segs[j].words).w[0] ?? ''))) tag(askC('download-to-shell', 'pipes a download into a shell'));
    const lines = [...new Set([seg.words.join(' '), unwrap(seg.words).w.join(' ')])];
    for (const r of controls) if (lines.some(l => controlMatches(r, l))) tag(r.effect === 'deny' ? deny(`controls:${r.id}`, `controls.json ${r.pattern}`) : askC(`controls:${r.id}`, `controls.json ${r.pattern}`));
    classifyWords(seg.words, { depth, hit: tag, controls }, seg.outs, seg.ins);
  }
  for (const s of subs) walk(s, { depth: depth + 1, hit, controls });
}

function controlMatches(r: ControlRule, line: string) {
  if (r.mode === 'exact') return line === r.prefix;
  if (!line.startsWith(r.prefix)) return false;
  const next = line[r.prefix.length];
  return r.mode === 'raw' || next === undefined || next === ' ' || !/\w/.test(r.prefix.at(-1) ?? '');
}

// Most severe verdict over all segments. B rules turn to allow when `allow` names them; C and deny never do.
export function classifyCommand(cmd: string, opts: ClassifyOptions = {}): Verdict {
  const allow = new Set(opts.allow ?? []), hits: Hit[] = [];
  const hit = (h: Hit) => hits.push(h.level === 'B' && h.decision === 'ask' && allow.has(h.rule) ? { ...h, decision: 'allow', reason: `${h.reason} (allowed: ${h.rule})` } : h);
  walk(cmd, { depth: 0, hit, controls: opts.controls ?? [] });
  if (SQL.test(cmd)) hit(askC('destructive-sql', 'destructive SQL'));
  let best: Verdict = { decision: 'allow', level: 'A', rule: 'default', reason: 'no rule matched' };
  for (const h of hits) if (rank(h) > rank(best)) best = h;
  return best;
}

// ---- controls.json ----
export function loadControls(path: string): ControlRule[] {
  const c = JSON.parse(readFileSync(path, 'utf8'));
  if (c?.schemaVersion !== 1 || !Array.isArray(c.controls)) throw new Error(`${path}: unsupported controls schema`);
  const rules: ControlRule[] = [];
  for (const x of c.controls) {
    if (x.effect !== 'deny' && x.effect !== 'ask') throw new Error(`${path}: ${x.id} effect must be deny or ask`);
    for (const pattern of Array.isArray(x.claude) ? x.claude : []) {
      const m = /^Bash\((.*)\)$/s.exec(pattern);
      if (!m || /\{[^}]*\}/.test(m[1])) continue;
      const body = m[1].trim().replace(/\s+/g, ' ');
      const [prefix, mode] = body.endsWith(':*') ? [body.slice(0, -2), 'word' as const] : body.endsWith('*') ? [body.slice(0, -1), 'raw' as const] : [body, 'exact' as const];
      rules.push({ id: x.id, effect: x.effect, pattern, prefix, mode });
    }
  }
  return rules;
}

// Walk up from dir to the first folder with harness.config.json; its controls/controls.json, if any.
function controlsAbove(dir: string): string | undefined {
  for (let d = resolve(dir); ; d = dirname(d)) {
    if (existsSync(join(d, 'harness.config.json'))) return existsSync(join(d, 'controls', 'controls.json')) ? join(d, 'controls', 'controls.json') : undefined;
    if (dirname(d) === d) return undefined;
  }
}

// Search order: $HARNESS_ROOT/controls/controls.json, then the ancestors of startDir (default: this script),
// then the ancestors of planRoot (the plan's repo root). An installed copy outside the checkout needs the last step.
export function findControls(startDir: string = dirname(fileURLToPath(import.meta.url)), planRoot?: string): string | undefined {
  const env = process.env.HARNESS_ROOT;
  if (env && existsSync(join(env, 'controls', 'controls.json'))) return join(env, 'controls', 'controls.json');
  return controlsAbove(startDir) ?? (planRoot ? controlsAbove(planRoot) : undefined);
}

// ---- paths ----
const lexists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };
// The protected rule of a repo-relative path, else null. checkPath and the fingerprint walk both use it.
export function protectedRel(rel: string): string | null {
  const r = rel.split(sep).join('/').toLowerCase(), parts = r.split('/'), base = parts.at(-1) ?? '';
  if (parts.includes('.git')) return '.git/';
  if (base.startsWith('.env') && base !== '.env.example') return '.env*';
  if (/(^|\/)\.claude\/settings[^/]*\.json$/.test(r)) return '.claude/settings*.json';
  if (parts[0] === 'controls') return 'controls/';
  if (parts.includes('.state')) return '.state/';
  if (/\.(pem|key)$/.test(base)) return '*.pem or *.key';
  return null;
}

// A path an agent may write: relative, inside root after resolve and realpath, not protected.
export function checkPath(path: string, root: string, opts: { allow?: string[] } = {}): { ok: boolean; reason?: string; needs?: string } {
  if (!path) return { ok: false, reason: 'empty path' };
  if (isAbsolute(path)) return { ok: false, reason: 'absolute path' };
  if (path.startsWith('~')) return { ok: false, reason: 'home path' };
  if (path.split(/[\\/]/).includes('..')) return { ok: false, reason: 'parent (..) segment' };
  let realRoot: string;
  try { realRoot = realpathSync(root); } catch { return { ok: false, reason: 'root does not exist' }; }
  const full = resolve(realRoot, path);
  let probe = full;
  while (!lexists(probe) && probe !== realRoot && dirname(probe) !== probe) probe = dirname(probe);
  let real: string;
  try { real = join(realpathSync(probe), relative(probe, full)); } catch { return { ok: false, reason: 'unresolvable symlink' }; }
  if (real !== realRoot && !real.startsWith(realRoot + sep)) return { ok: false, reason: 'outside root (symlink)' };
  // An owned path must be its own real path: no symlink at it or in a folder above it inside the repo.
  // Otherwise two spellings could own the same file, and the fingerprint would follow the link.
  if (real !== full) return { ok: false, reason: 'symlink inside the repo (or a different letter case); name the real path' };
  for (const rel of [relative(realRoot, full), relative(realRoot, real)]) {
    const p = protectedRel(rel);
    if (p) return { ok: false, reason: `protected: ${p}` };
    if (/^\.github\/workflows(\/|$)/i.test(rel.split(sep).join('/')) && !(opts.allow ?? []).includes('ci')) return { ok: false, reason: '.github/workflows/ needs ci', needs: 'ci' };
  }
  return { ok: true };
}

// ---- redaction ----
// A shell word is a run of joined parts: "..." (a backslash escapes the next character), $'...' (the same), '...',
// a backslash escape (an escaped space, or a backslash-newline that joins the next line), or a plain character.
// A quote that opens the word and never closes runs to the end of the input: leak-safe. A quote later in the word joins
// only when it closes, so the wrap quote in -> "K=v" (where) ends the word. Each part starts with its own character, and
// a failed later quote is tried once, so the scan stays linear. `plain` is the class of plain characters.
const shellWord = (plain: string) =>
  `(?:"(?:[^"\\\\]|\\\\[\\s\\S]?)*"?|\\$'(?:[^'\\\\]|\\\\[\\s\\S]?)*'?|'[^']*'?|\\\\(?:\\r\\n|[\\s\\S])?|${plain})`
  + `(?:"(?:[^"\\\\]|\\\\[\\s\\S])*"|\\$'(?:[^'\\\\]|\\\\[\\s\\S])*'|'[^']*'|\\\\(?:\\r\\n|[\\s\\S])?|${plain})*`;
// NAME=value for a secret-like name. Only such names match, so an ordinary name never takes text that holds a secret one.
const NAMED = /\b((?:export\s+)?)((?=[A-Za-z0-9_]*?(?:secret|token|password|passwd|key|cookie))[A-Za-z_][A-Za-z0-9_]*)=/gi;
const NAMED_WORD = new RegExp(shellWord(`[^\\s"'\\\\]`), 'y');
// The shell word at `from` read through JSON (or YAML double-quoted) string escapes, for an assignment that sits inside
// such a string, as in {"cmd": "API_KEY=\"v w\" curl"}: \" is a quote, \\ a backslash, \n \r \t white space. A raw "
// ends the string. A raw line end ends the word outside quotes; inside a quote it is part of the value (YAML folds it).
// Three or more backslashes before a quote are a string inside a string (JSON in JSON): its quotes cannot be told apart
// here, so the value runs to the end of the outer string. The reading counts only when the word holds a backslash; else
// the end is `from` and the plain shell reading stands. The caller masks all the scan read, so the work stays linear.
function escapedWordEnd(s: string, from: number): number {
  let i = from, end = from, q = '', esc = false, slash = false;
  while (i < s.length) {
    let c = s[i], n = 1;
    if (c === '"') break;
    if ((c === '\n' || c === '\r') && !q) break;
    if (c === '\\') {
      slash = true;
      // A run of backslashes is counted once: its pairs are backslash units, read here, and an odd last one escapes the
      // next character, read by the next turn of the loop.
      let k = 1;
      while (s[i + k] === '\\') k++;
      if (k >= 3 && s[i + k] === '"') return stringEnd(s, i);
      if (k >= 2) {
        for (let p = 0; p < k >> 1; p++) { if (esc) esc = false; else if (q !== "'") esc = true; }
        i += k & ~1;
        end = i;
        continue;
      }
      const d = s[i + 1] ?? '';
      n = 2;
      c = d === 'n' || d === 'r' || d === 't' || d === '\n' || d === '\r' ? ' ' : d;
    }
    if (esc) esc = false;
    else if (q === "'") { if (c === "'") q = ''; }
    else if (c === '\\') esc = true;
    else if (q === '"') { if (c === '"') q = ''; }
    else if (/\s/.test(c) || ';&|<>()'.includes(c)) break;
    else if (c === '"' || c === "'") q = c;
    i += n;
    end = i;
  }
  return slash ? Math.min(end, s.length) : from;
}
// The end of the JSON string that holds `from`: the next " that no backslash escapes, or the line end.
function stringEnd(s: string, from: number): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === '"' || s[i] === '\n' || s[i] === '\r') return i;
  }
  return s.length;
}
// The end of an assignment's value word at `from`: the later of the plain shell reading (`word`) and the escaped reading.
function assignEnd(s: string, from: number, word: RegExp): number {
  word.lastIndex = from;
  const m = word.exec(s);
  return Math.max(m ? from + m[0].length : from, escapedWordEnd(s, from));
}
function maskNamed(text: string): string {
  let out = '', last = 0;
  for (const m of text.matchAll(NAMED)) {
    if (m.index < last || !/SECRET|TOKEN|PASSWORD|PASSWD|KEY|COOKIE/i.test(m[2])) continue;
    const start = m.index + m[0].length, end = assignEnd(text, start, NAMED_WORD);
    if (end === start) continue;
    out += text.slice(last, start) + '[REDACTED]';
    last = end;
  }
  return out + text.slice(last);
}
// A field name is secret when one of its words is: API_TOKEN, client_secret, apiKey, X-APIToken, X-Api-Key. `keywords` and `tokens` are not.
// Cookie and Set-Cookie carry session secrets, and `cookies` is the usual name of a stored cookie list.
const SECRET_WORDS = new Set(['secret', 'token', 'password', 'passwd', 'key', 'apikey', 'authorization', 'credential', 'credentials', 'cookie', 'cookies']);
// The name is also read without the camel-case split, so letter case alone hides nothing: aUtHoRiZaTiOn, x-aPi-KeY.
const hasSecretWord = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).some(w => SECRET_WORDS.has(w));
const secretName = (name: string) => hasSecretWord(name)
  || hasSecretWord(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2'));
// A YAML key is secret like a field name, and a plural counts (api_keys). A dotted or spaced key (api.key, api key)
// is secret by its last part only, so `Key points` and `secret.name` are not.
const yamlSecret = (key: string) => secretName((/[.\s]/.test(key) ? key.split(/[.\s]+/).pop() ?? '' : key).replace(/s$/i, ''));
// "name": value in JSON, or 'name': value in a Python literal, for a secret name.
// The value may be a string in either quote, a number, true, false, null, True, False, or None.
const JSON_FIELD = /((["'])([A-Za-z0-9_.-]+)\2\s*:\s*)("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|-?\d[\d.eE+-]*|true|false|null|True|False|None)/g;
// "name": { or 'name': [ : a JSON (or Python literal) field whose value is an object or an array.
const COMPOSITE = /((["'])([A-Za-z0-9_.-]+)\2\s*:\s*)[[{]/g;
// The end of the object or array that opens at `from`: just after its matching bracket. Brackets in strings do not count.
// When the brackets do not balance (one never closes), the end of the input: the rest may all be the secret.
// With `yaml`, a # after a space or a line start opens a comment to the end of the line, so a bracket in it does not count.
function compositeEnd(s: string, from: number, yaml = false): number {
  const want: string[] = [];
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'") { for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++; continue; }
    if (yaml && c === '#' && /[ \t\r\n]/.test(s[i - 1])) { i = lineEnd(s, i) - 1; continue; }
    if (c === '{' || c === '[') want.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') { if (want.pop() !== c) break; if (!want.length) return i + 1; }
  }
  return s.length;
}
// A secret-named object or array is masked whole: {"token":{"v":"x"}} gives {"token":"[REDACTED]"}.
function maskComposites(text: string): string {
  let out = '', last = 0;
  for (const m of text.matchAll(COMPOSITE)) {
    if (m.index < last || !secretName(m[3])) continue;
    const start = m.index + m[1].length;
    out += text.slice(last, start) + '"[REDACTED]"';
    last = compositeEnd(text, start);
  }
  return out + text.slice(last);
}
// key: value or key = value, for these exact key names (any case, optionally quoted). `tokens used: 5` is not one.
// A dotted or spaced form counts: api.key, api key, db.password, client.secret. The parts may be split by tabs or a run of spaces.
// A quote before the key counts too, as in echo "token: v" or say 'password: v'.
const PART_GAP = '(?:[_.-]|[ \\t]+)';
const KEY_HEAD = new RegExp(`(^|[\\s{,;(.]|["'\u201c\u201d\u2018\u2019])(["']?)(token|secret|password|passwd|api${PART_GAP}?key|access${PART_GAP}key|private${PART_GAP}key|client${PART_GAP}secret|(?:set${PART_GAP})?cookie)\\2(\\s*[:=]\\s*)`, 'gim');
// "name": value with any secret-like name, in straight or curly quotes. JSON_FIELD masks a one-line value first; this
// catches the rest, such as a string over two lines ("api_token": "v<newline>w") or a curly-quoted key.
const QUOTED_KEY = /(^|[^A-Za-z0-9_])(["'\u201c\u201d\u2018\u2019])([A-Za-z0-9_.-]+)["'\u201c\u201d\u2018\u2019](\s*:\s*)/g;
const quotedKeyOk = (m: RegExpMatchArray) => secretName(m[3]) && !(m[2] === "'" && m[3].toLowerCase() === 'key');
// key=value with no spaces is a shell assignment: its value is one word, and the command after it stays.
// A backslash escape, such as an escaped space, is part of the word.
const SHELL_WORD = new RegExp(shellWord(`[^\\s,;}"'\\\\]`), 'y');
// A JSON or Python field: a quoted key, one whole quoted string, then , } ] or the end of the line. Its structure stays.
const QUOTED_FIELD = /(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')(?=[ \t]*(?:[,}\]]|\r?\n|$))/y;
const lineEnd = (s: string, from: number) => { const nl = /\r?\n/g; nl.lastIndex = from; return nl.exec(s)?.index ?? s.length; };
// Curly quotes: “ closes at ”, ‘ at ’. A ’ before a letter or a digit is an apostrophe (it’s), not the end, and a doubled
// closing quote is read as an escaped one, as in YAML '' (leak-safe: the value goes on).
const CURLY = /[\u201c\u201d\u2018\u2019]/;
const curlyClose = (q: string) => q === '\u201c' || q === '\u201d' ? '\u201d' : '\u2019';
// Just after the quote that closes the quote at `from`, over line ends; the end of the input when it never closes.
// In double quotes a backslash escapes the next character. In single quotes '' is an escaped quote (YAML), not the end.
function quoteEnd(s: string, from: number): number {
  const q = s[from];
  if (CURLY.test(q)) {
    const close = curlyClose(q);
    for (let i = from + 1; i < s.length; i++) {
      if (s[i] !== close) continue;
      if (s[i + 1] === close) { i++; continue; }
      if (close === '\u2019' && /[\p{L}\p{N}]/u.test(s[i + 1] ?? '')) continue;
      return i + 1;
    }
    return s.length;
  }
  for (let i = from + 1; i < s.length; i++) {
    if (s[i] === q) { if (q === "'" && s[i + 1] === q) { i++; continue; } return i + 1; }
    if (q === '"' && s[i] === '\\') i++;
  }
  return s.length;
}
// The index of the quote `q` that closes a shell argument, from `from` on and over line ends; the end of the input when
// none does. A backslash skips the next character in both quote kinds, so the end is never before the shell's.
function argClose(s: string, q: string, from: number): number {
  for (let i = from; i < s.length; i++) { if (s[i] === q) return i; if (s[i] === '\\') i++; }
  return s.length;
}
// A value that an earlier pass masked to the end of its line. Its line ends the value: a second pass must not mask more.
const DONE = /(["']?)\[REDACTED\]\1[ \t]*(?=\r?\n|$)/y;
const done = (s: string, at: number) => { DONE.lastIndex = at; return DONE.test(s); };
// The value after YAML anchors and tags (&a, !!str) at `from`, so a quote or a bracket after them is still found.
const PROPS = /(?:[&!]\S*[ \t]+)*/y;
const afterProps = (s: string, from: number) => { PROPS.lastIndex = from; PROPS.exec(s); return PROPS.lastIndex; };
// Any other value after `:` or a spaced `=` is masked to the end of the line: quoted chunks, brackets, and [REDACTED] parts too.
// A value that opens [ or { is masked to its matching bracket's line, or to the end of the input when it never closes.
function maskKeyLines(text: string): string {
  // cookie: v is a header line, masked by maskHeaders; here only cookie = v and cookie=v count.
  return maskKeys(maskKeys(text, KEY_HEAD, m => !(/cookie$/i.test(m[3]) && m[4].includes(':'))), QUOTED_KEY, quotedKeyOk);
}
function maskKeys(text: string, re: RegExp, ok: (m: RegExpMatchArray) => boolean): string {
  let out = '', last = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index + m[0].length, q = m[2];
    if (m.index < last || start >= text.length || !ok(m)) continue;
    // `oneEnd`: the end of a value that ends early, a shell word or a whole quoted JSON string. Else the value is the rest.
    let oneEnd: number | undefined;
    if (m[4] === '=') { oneEnd = assignEnd(text, start, SHELL_WORD); if (oneEnd === start) continue; }
    else if (q === '"' || q === "'") { QUOTED_FIELD.lastIndex = start; if (QUOTED_FIELD.exec(text)) oneEnd = QUOTED_FIELD.lastIndex; }
    const one = oneEnd !== undefined;
    let end = oneEnd ?? lineEnd(text, start);
    // An anchor or a tag may stand first (token: &a "v"). A # may open a YAML comment, or be text: the later end wins.
    const v = one ? start : afterProps(text, start);
    if (!one && (text[v] === '[' || text[v] === '{')) end = Math.max(end, lineEnd(text, Math.max(compositeEnd(text, v), compositeEnd(text, v, true))));
    // A quoted value (straight or curly) that does not close on its line is masked to the line of its closing quote,
    // or to the end of the input.
    if (!one && /["'\u201c\u201d\u2018\u2019]/.test(text[v] ?? '')) end = Math.max(end, lineEnd(text, quoteEnd(text, v)));
    // A quote before the key, as in echo "token: v", may open an argument that goes on over the line end: mask to the
    // line of its closing quote, unless an earlier pass already masked this value.
    const lead = m[1][0] ?? '';
    if (!one && /["'\u201c\u201d\u2018\u2019]/.test(lead) && !done(text, start)) {
      const close = quoteEnd(text, m.index);
      if (close > lineEnd(text, start)) end = Math.max(end, lineEnd(text, close));
    }
    // keep the value's straight quote, else the key's, so a second pass changes nothing
    const c = /["']/.test(text[start]) ? text[start] : one || !/["']/.test(q) ? '' : q;
    out += text.slice(last, start) + (c ? `${c}[REDACTED]${c}` : '[REDACTED]');
    last = end;
  }
  return out + text.slice(last);
}
// A header line: Authorization or Proxy-Authorization, or a hyphenated secret name such as X-Api-Key or X-Auth-Token.
// A space before the colon is allowed: Authorization : v. Group 1 is a quote (straight or curly) and the spaces after it,
// as in ' Authorization: v', or one whitespace character, or nothing at the start of a line.
// Cookie and Set-Cookie carry session secrets too.
const HEADER = /(^|["'\u201c\u201d\u2018\u2019][ \t]*|\s)((?:Proxy-)?Authorization|Cookie|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)([ \t]*:[ \t]*)/gim;
// A shell word joined right after a closing quote. It does not start at , } ] so JSON around a quoted command stays.
const JOINED = new RegExp(`(?=[^\\s,;&|()<>}\\]])${shellWord(`[^\\s"'\\\\;&|()<>]`)}`, 'y');
// `case WORD in`, with a bounded word so that each test reads a bounded amount of text.
const CASE_IN = /case[ \t]+(?:"[^"\r\n]{0,200}"|'[^'\r\n]{0,200}'|[^\s;&|()<>"']{1,200})[ \t]+in(?![A-Za-z0-9_])/y;
const secretHeader = (name: string) => secretName(name) || /^(?:set-)?cookie$/i.test(name);
function maskHeaders(text: string): string {
  let out = '', last = 0;
  // The shell quote state at `at`, read left to right from the start of the line: '"', "'", or '' outside quotes.
  // In double quotes a backslash escapes the next character and a single quote is plain text. In single quotes all text
  // is plain up to the next single quote. Outside quotes a backslash escapes the next character. A line end resets the state.
  // The scan moves forward only, so all the calls together read the text once.
  // `$'...'` is an ANSI-C string (state '$'): a backslash escapes the next character, and the next unescaped `'` closes it.
  // `$(` or a backquote outside single quotes starts a command substitution: the state before it is saved on a stack with
  // its closer, and the scan starts outside quotes. A `(` inside it pushes too. Outside quotes, the closer on top of the
  // stack (`)` or a backquote) pops it. A line end clears the stack.
  // Inside a substitution, `case` opens a case statement only in command position (first in the substitution, or after
  // ( ` ; & | { or a pattern's `)`) and when `WORD in` follows; `esac` in command position closes it. While one is open,
  // a `)` ends a case pattern, as in `case x in a)`, and does not close the substitution.
  // Any word `case` inside a substitution makes the line `unsure`: the scan may misread it, so the value is masked to the
  // end of the line and over every line that a quote of either kind may hold open.
  let seen = 0, state = '', escaped = false, dollar = false, cmd = false, unsure = false;
  const outer: { state: string; close: string; cases: number }[] = [];
  const word = (w: string, at: number) => text.startsWith(w, at) && !/[A-Za-z0-9_]/.test(text[at - 1] ?? '') && !/[A-Za-z0-9_]/.test(text[at + w.length] ?? '');
  const quoteState = (at: number) => {
    for (; seen < at; seen++) {
      const c = text[seen], afterDollar = dollar;
      dollar = false;
      if (c === '\n' || c === '\r') { state = ''; escaped = false; outer.length = 0; cmd = false; unsure = false; }
      else if (escaped) escaped = false;
      else if (c === '\\' && state !== "'") { escaped = true; if (!state) cmd = false; }
      else if (state === "'" || state === '$') { if (c === "'") state = ''; }
      else if (c === '(' && (afterDollar || (outer.length && !state))) { outer.push({ state, close: ')', cases: 0 }); state = ''; cmd = true; }
      else if (c === '`' && !(state === '' && outer.at(-1)?.close === '`')) { outer.push({ state, close: '`', cases: 0 }); state = ''; cmd = true; }
      else if (state) { if (c === state) state = ''; else dollar = c === '$'; }
      else if (c === ')' && outer.at(-1)?.close === ')' && outer.at(-1)!.cases > 0) cmd = true; // a case pattern ends
      else if ((c === ')' || c === '`') && outer.at(-1)?.close === c) { state = outer.pop()!.state; cmd = false; }
      else if (outer.length && c === 'c' && word('case', seen)) {
        unsure = true;
        CASE_IN.lastIndex = seen;
        if (cmd && CASE_IN.test(text)) outer.at(-1)!.cases++;
        cmd = false;
      }
      else if (outer.length && c === 'e' && word('esac', seen)) { if (cmd && outer.at(-1)!.cases > 0) outer.at(-1)!.cases--; cmd = false; }
      else if (c === "'") { state = afterDollar ? '$' : "'"; cmd = false; }
      else if (c === '"') { state = c; cmd = false; }
      else { dollar = c === '$'; if (';&|{'.includes(c)) cmd = true; else if (c !== ' ' && c !== '\t') cmd = false; }
    }
    return state === '$' ? "'" : state;
  };
  // True when the same scan, started outside quotes at `from`, ends its line inside an open quote. Then the argument's
  // closing quote is unsure. One backward pass per line gives the answer for every start, so the work stays linear.
  // o, d, s, oe, de: the scan ends open when it stands at i outside, in double, in single, or after a backslash outside or in double.
  let tailFrom = 0, tailStop = -1, tail = new Uint8Array(0);
  const endsOpen = (from: number) => {
    if (from > tailStop) {
      tailFrom = from; tailStop = lineEnd(text, from);
      tail = new Uint8Array(tailStop - tailFrom + 1);
      let o = 0, d = 1, s = 1, oe = 0, de = 1;
      for (let i = tailStop - 1; i >= tailFrom; i--) {
        const c = text[i];
        [o, d, s, oe, de] = c === '\\' ? [oe, de, s, o, d] : c === '"' ? [d, o, s, o, d] : c === "'" ? [s, d, o, o, d] : [o, d, s, o, d];
        tail[i - tailFrom] = o;
      }
    }
    return tail[from - tailFrom] === 1;
  };
  for (const m of text.matchAll(HEADER)) {
    if (m.index < last || !secretHeader(m[2])) continue;
    const start = m.index + m[0].length, quote = text[start], lead = m[1][0] ?? '';
    // A quote before the name puts the value in a quoted argument only when the scan ends inside quotes at the name.
    // Else that quote closes other text, as in "note" X-Api-Key: v "w", and the value runs to the end of the line.
    // A curly quote before the name is not a shell quote: the value runs to the end of the line (and see below).
    const st = quoteState(m.index + m[1].length), lineUnsure = unsure;
    const arg = /["']/.test(lead) ? st || undefined : CURLY.test(lead) ? undefined : lead;
    const inArg = arg === '"' || arg === "'", quoted = /["'\u201c\u201d\u2018\u2019]/.test(m[1]);
    // A YAML comment after the key (api-key:   # note) is masked, and its # stays, so the YAML pass still masks the block under it.
    if (quote === '#' && /[ \t]$/.test(m[3]) && !quoted) {
      out += text.slice(last, start) + '# [REDACTED]';
      last = lineEnd(text, start);
      continue;
    }
    // A key that heads a YAML block or a flow value is left whole for the YAML pass, which masks every line of the value.
    if (!quoted && headsYaml(text, m.index + m[1].length, start)) continue;
    let end = start;
    // A backslash escapes the next character. A backslash before a line end joins the next line (header continuation).
    // Inside a quoted argument ('Authorization: v' or "X-Api-Key: v"), the value ends at the next unescaped quote of the
    // type the scan is inside; the other quote is part of the value, as in Digest username="u".
    // Outside one, the value runs to the end of the line.
    const rest = arg === '"' ? /(?:\\(?:\r\n|[\s\S])?|[^\r\n"\\])*/y
      : arg === "'" ? /(?:\\(?:\r\n|[\s\S])?|[^\r\n'\\])*/y
      : /(?:\\(?:\r\n|[\s\S])?|[^\r\n\\])*/y;
    if (quote === '"' || quote === "'") {
      end++;
      let closed = false;
      while (end < text.length && text[end] !== '\r' && text[end] !== '\n') {
        const c = text[end++];
        // In single quotes '' is an escaped quote (YAML), not the end: 'v''<newline>w' goes on to the next line.
        if (c === quote) { if (quote === "'" && text[end] === "'") { end++; continue; } closed = true; break; }
        if (c === '\\' && end < text.length && text[end] !== '\r' && text[end] !== '\n') end++;
      }
      // A quoted value outside a quoted argument that does not close on its line (a YAML value over two lines) is masked
      // to the line of its closing quote, or to the end of the input when it never closes.
      if (!inArg && !closed) end = Math.max(end, lineEnd(text, quoteEnd(text, start)));
      // Text after the quoted part is part of the value too, as in "realm" v or "" v: mask it like an unquoted value.
      rest.lastIndex = end;
      if (rest.exec(text)) end = rest.lastIndex;
    } else {
      // An escaped quote is part of the value: curl -H "X-Api-Key: \"v\"" masks \"v\", not only the backslash.
      if (/\s/.test(text[start] ?? ' ')) continue;
      // An anchor or a tag before a quoted value over two lines (api-key: &a "v...) is masked to the closing quote's line.
      // A curly-quoted value (token: “v) is masked the same way outside a quoted argument.
      const v = inArg ? start : afterProps(text, start);
      if ((v > start && /["']/.test(text[v] ?? '')) || (!inArg && CURLY.test(text[v] ?? ''))) end = lineEnd(text, quoteEnd(text, v));
      rest.lastIndex = start;
      rest.exec(text);
      end = Math.max(end, rest.lastIndex);
    }
    // A value that an earlier pass masked to the end of its line is not read over the line end again.
    const eol = lineEnd(text, start), again = done(text, start);
    let close = '';
    if (lineUnsure) {
      // The scan may have misread a `case`: mask to the end of the line, and to the line of the closing quote of either
      // kind when it is on a later line.
      end = Math.max(end, eol);
      if (!again) for (const q of ['"', "'"]) { const c = argClose(text, q, start); if (c > eol) end = Math.max(end, lineEnd(text, c)); }
    } else {
      // A quoted argument goes on over the line end until its closing quote, as in 'Authorization: v<newline>w'.
      if (inArg && !again) { const c = argClose(text, arg, start); if (c > eol) end = Math.max(end, c); }
      // A curly quote before the name: mask to the line of its closing quote when that is on a later line.
      if (CURLY.test(lead) && !again) { const c = quoteEnd(text, m.index); if (c > eol) end = Math.max(end, lineEnd(text, c)); }
      if (inArg && text[end] === arg) {
        // When the text after the closing quote leaves a quote open, the closing quote is unsure: mask to the end of the line.
        if (endsOpen(end + 1)) end = lineEnd(text, end);
        else {
          // The shell joins a word right after the closing quote to the same argument, as in 'X-Api-Key: "a"'v: mask it too.
          JOINED.lastIndex = end + 1;
          if (JOINED.exec(text)) { close = arg; end = JOINED.lastIndex; }
        }
      }
    }
    out += text.slice(last, start) + '[REDACTED]' + close;
    last = end;
  }
  return out + text.slice(last);
}
// A YAML block head: a key alone on its line, maybe quoted ("api_keys":), maybe a list item (- api_keys:),
// maybe with an anchor, a tag, or a block scalar indicator (&a, !!seq, |, >-). Groups: dashes, quote, key, colon, indicators, comment.
// The key may be dotted or spaced: api.key:, api key:.
const YAML_KEY = '[A-Za-z_][A-Za-z0-9_.-]*(?:[ \\t]+[A-Za-z0-9_.-]+)*';
const YAML_HEAD = new RegExp(`^((?:-[ \\t]+)*)(["']?)(${YAML_KEY})\\2([ \\t]*:)((?:[ \\t]+(?:[&!]\\S*|[|>][-+0-9]*))*)([ \\t]+#.*|[ \\t]*)$`);
// A YAML flow value under an unquoted secret key: secrets: [a, b] or tokens: {a: b}. An anchor or a tag may come first:
// token: &a [a, b]. Groups: head up to the value, key, anchors and tags. A quoted key is left to the JSON rules, so
// pretty-printed JSON "tokens": [1, 2] stays. A [REDACTED] from an earlier pass is not a flow value.
const YAML_FLOW = new RegExp(`^((?:-[ \\t]+)*(${YAML_KEY})[ \\t]*:[ \\t]*)((?:[&!]\\S*[ \\t]+)*)(?:\\{|\\[(?!REDACTED\\]))`);
// A YAML line ends at \r\n or \n. Text that ends at a lone \r is not a YAML line: no YAML rule reads it, and the key rules still do.
const YAML_EOL = /\r\n|[\r\n]/g;
// True when the key at `key` starts its line (after indentation and list dashes) and that line is a YAML block head or opens a flow value.
function headsYaml(text: string, key: number, value: number): boolean {
  let from = key;
  while (from > 0 && (text[from - 1] === ' ' || text[from - 1] === '\t' || text[from - 1] === '-')) from--;
  if ((from > 0 && text[from - 1] !== '\n' && text[from - 1] !== '\r') || !/^[ \t]*(?:-[ \t]+)*$/.test(text.slice(from, key))) return false;
  YAML_EOL.lastIndex = value;
  const eol = YAML_EOL.exec(text);
  if (eol?.[0] === '\r') return false;
  const body = text.slice(key, eol?.index ?? text.length);
  return YAML_FLOW.test(body) || YAML_HEAD.test(body);
}
// The width of an indent, with a tab as `tab` columns (1) or as a move to the next multiple of 8 (8).
function indentWidth(ws: string, tab: 1 | 8): number {
  let w = 0;
  for (const ch of ws) w = ch === '\t' && tab === 8 ? (Math.floor(w / 8) + 1) * 8 : w + 1;
  return w;
}
// A YAML list item: a dash, then a space, a tab, or the line end.
const YAML_DASH = /^-(?:[ \t]+|$)/;
// Keep YAML list structure; retain the existing key-line handling outside lists and in comments.
// YAML forbids tabs in indentation, but text may hold them. An indent with a tab is compared both ways, a tab as one
// column and as a move to the next multiple of 8, and a line is deeper when either reading says so (leak-safe).
function maskYamlLists(text: string): string {
  const out: string[] = [];
  let last = 0, block: [number, number] | undefined, scalar = false;
  // The lines are found one by one from the last line end, so the scan is linear in the input.
  for (let next = 0; next < text.length;) {
    YAML_EOL.lastIndex = next;
    const eol = YAML_EOL.exec(text), index = next, end = eol?.index ?? text.length;
    const m = { 0: text.slice(index, end) + (eol?.[0] ?? ''), 1: text.slice(index, end), 2: eol?.[0] ?? '', index };
    next = end + m[2].length;
    // A line inside a flow value masked below is already gone.
    if (m.index < last || m[2] === '\r') continue;
    const line = m[1], whitespace = /^[ \t]*/.exec(line)?.[0] ?? '';
    const body = line.slice(whitespace.length);
    if (block !== undefined) {
      const w1 = indentWidth(whitespace, 1), w8 = indentWidth(whitespace, 8);
      const deeper = w1 > block[0] || w8 > block[1], atColumn = w1 >= block[0] || w8 >= block[1];
      // In a | or > block scalar, a deeper line that starts with # is content, not a comment.
      if (!body || (body.startsWith('#') && !(scalar && deeper))) {
        out.push(maskKeyLines(m[0]));
        last = m.index + m[0].length;
        continue;
      }
      const dash = YAML_DASH.exec(body)?.[0];
      if (deeper || (atColumn && dash !== undefined)) {
        // A bare dash holds no value (its item is on the lines below): it stays.
        out.push(body === '-' ? m[0] : whitespace + (dash ?? '') + '[REDACTED]' + m[2]);
        last = m.index + m[0].length;
        continue;
      }
      block = undefined;
    }
    const flow = YAML_FLOW.exec(body);
    if (flow && yamlSecret(flow[2])) {
      // Masked to the line of the closing bracket, or to the end of the input when it never closes, as in maskKeyLines.
      // An anchor or a tag before the bracket is masked with the value. A ] in a YAML comment does not close it.
      const open = m.index + whitespace.length + flow[1].length;
      out.push(maskKeyLines(text.slice(last, m.index)), text.slice(m.index, open), '[REDACTED]');
      last = lineEnd(text, compositeEnd(text, open + flow[3].length, true));
      continue;
    }
    const head = YAML_HEAD.exec(body);
    if (!head || !yamlSecret(head[3])) continue;
    // An indicator may be the secret itself (password: !x): it is masked, and its comment goes with it, as in maskKeyLines.
    const headLine = head[5] ? whitespace + head[1] + head[2] + head[3] + head[2] + head[4] + ' [REDACTED]' + m[2] : m[0];
    out.push(maskKeyLines(text.slice(last, m.index)), headLine);
    last = m.index + m[0].length;
    // The block's items sit at the key's column or deeper; for "- key:" that column is after the dash.
    // A | or > block scalar holds every deeper line than the line itself, so "- key: |" counts from the dash.
    scalar = /[|>]/.test(head[5]);
    const indent = whitespace + (scalar ? '' : head[1]);
    block = [indentWidth(indent, 1), indentWidth(indent, 8)];
  }
  out.push(maskKeyLines(text.slice(last)));
  return out.join('');
}
export function redact(text: string): string {
  // Mask whole headers before token rules can replace only part of their value.
  const tokens = maskHeaders(text)
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]')
    .replace(/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[REDACTED]')
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]')
    // A JWT is looked for once in each run of token characters, at the first eyJ after a word boundary. A later eyJ in the
    // same run ends at the same place, so it cannot match when the first does not. This keeps the scan linear.
    .replace(/(?<![A-Za-z0-9_-])((?:(?!\beyJ)[A-Za-z0-9_-])*)\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '$1[REDACTED]')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]')
    // The password in a URL: scheme://user:PASS@host. The scheme starts after a non-scheme character, so the scan stays linear.
    // The user part stops at / ? # [ and the password runs to the LAST @ before / ? # or a space, so a password that holds
    // @ is masked whole. When no @ comes before / ? #, a password that is not a port (not all digits) may hold / ? # itself:
    // it runs to the first @ before a space or the next ://. A port, as in https://host:8080?e=a@b, is never masked.
    // A scan stops at the next ://, so each URL's text is read by one match only: linear.
    .replace(/(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:/?#@[\]]*:)(?:[^\s/?#]*@|(?![0-9]*(?:[/?#\s]|$))(?:(?!:\/\/)[^\s@])+@)/g, '$1[REDACTED]@');
  // A secret-named field is masked whole, also when a part of it is already [REDACTED]. The result is stable.
  const fields = maskComposites(tokens)
    .replace(JSON_FIELD, (m, head: string, q: string, name: string, value: string) => {
      // A Python 'key' alone is most often a key name, as in {'key': 'ArrowLeft'}. It stays, as it did before Python fields were masked.
      if (!secretName(name) || (q === "'" && name.toLowerCase() === 'key')) return m;
      const c = value[0] === "'" || (value[0] !== '"' && q === "'") ? "'" : '"';
      return `${head}${c}[REDACTED]${c}`;
    });
  return maskContinuations(maskNamed(maskYamlLists(fields)));
}
// A key line whose value is masked to the line end, as in `token: [REDACTED]`, may go on below: a YAML plain value goes
// on over lines indented deeper than its key (token: v<newline>  w), and so does an HTTP header (folded line).
// Every later line indented deeper than the key's column (after list dashes) is masked, over blank and comment lines,
// up to the first other line. One pass over the lines; each line is read a fixed number of times, so the work is linear.
const MASKED_END = /\[REDACTED\]["']?[ \t]*$/;
const KEY_BEFORE_MASK = /[:=][ \t]*["']?$/;
const KEY_ONLY = /^["'\u201c\u2018]?[A-Za-z_][\w.-]*(?:[ \t]+[\w.-]+)*["'\u201d\u2019]?[ \t]*$/;
function maskContinuations(text: string): string {
  const out: string[] = [];
  let block: [number, number] | undefined;
  for (let next = 0; next < text.length;) {
    YAML_EOL.lastIndex = next;
    const eol = YAML_EOL.exec(text), end = eol?.index ?? text.length, nl = eol?.[0] ?? '';
    const line = text.slice(next, end);
    next = end + nl.length;
    const ws = /^[ \t]*/.exec(line)![0];
    if (block) {
      // Blank lines and comment lines do not end the value.
      if (!line.slice(ws.length) || line[ws.length] === '#') { out.push(line + nl); continue; }
      if (indentWidth(ws, 1) > block[0] || indentWidth(ws, 8) > block[1]) {
        // List structure stays: a dash keeps its place, and a bare dash holds no value.
        const body = line.slice(ws.length), dash = YAML_DASH.exec(body)?.[0] ?? '';
        out.push(body === '-' ? line + nl : ws + dash + '[REDACTED]' + nl);
        continue;
      }
      block = undefined;
    }
    out.push(line + nl);
    const m = MASKED_END.exec(line);
    if (!m) continue;
    const before = line.slice(0, m.index), lead = /^[ \t]*(?:-[ \t]+)*/.exec(before)![0], sep = KEY_BEFORE_MASK.exec(before);
    // Only the key stands between the indent (and dashes) and the : or = before the masked value.
    if (sep && KEY_ONLY.test(before.slice(lead.length, sep.index))) block = [indentWidth(lead, 1), indentWidth(lead, 8)];
  }
  return out.join('');
}
