import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {digest, loadSnapshot, publish} from '../src/core.ts';
import {install} from '../src/install.ts';
import {confirmStep} from '../src/manual-steps.ts';
import {skillsInstall} from '../src/skills.ts';
import {auditHarness, formatAudit} from '../src/audit.ts';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = join(REPO_ROOT, 'src/cli.ts');
const REAL_BUILDER = join(REPO_ROOT, 'tools/agents/bin/md-view.sh');

const SOURCE_BUILDER = '#!/usr/bin/env bash\n# SYNTHETIC-BUILDER-CONTENT-V1\necho ok\n';
const STALE_BUILDER = '#!/usr/bin/env bash\n# SYNTHETIC-BUILDER-CONTENT-V2\necho ok\n';
const SENTINEL_SECRET = 'SYNTHETIC-PRIVATE-SENTINEL-DO-NOT-LEAK-7391';

const sha256 = (data:string|Buffer) => createHash('sha256').update(data).digest('hex');

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'harness-audit-builder-'));
  const root = join(base, 'root');
  const home = join(base, 'home');
  const sourceRoot = join(base, 'tools');
  const source = join(sourceRoot, 'skills');
  const sourceBin = join(sourceRoot, 'bin');
  const installedBin = join(home, '.agents', 'bin');

  for (const d of [root, home, join(source, 'alpha'), sourceBin, installedBin]) {
    await mkdir(d, {recursive: true});
  }
  await writeFile(join(source, 'alpha', 'SKILL.md'), 'alpha\n');
  await writeFile(join(sourceBin, 'md-view.sh'), SOURCE_BUILDER, {mode: 0o755});
  await writeFile(join(root, 'core.md'), '# Rules\nBuild a tracer bullet.');
  await writeFile(join(root, 'reference.md'), '# Guide\nVerify.');
  await writeFile(
    join(root, 'harness.config.json'),
    JSON.stringify({core: 'core.md', documents: [{id: 'guide', title: 'Engineering', domain: 'engineering', path: 'reference.md', sourceUrl: null}]}),
  );
  await publish(root, '1.0.0', digest(await loadSnapshot(root)), true);

  for (const p of ['claude', 'codex', 'antigravity', 'cursor-files']) {
    await install(root, p, home);
  }
  await confirmStep(root, 'cursor-user-rules');
  await skillsInstall(root, ['alpha'], {home, source});

  return {
    base,
    root,
    home,
    sourceRoot,
    source,
    sourceBuilder: join(sourceBin, 'md-view.sh'),
    installedBuilder: join(installedBin, 'md-view.sh'),
    opts: {home, source},
  };
}

type TreeEntry = {path:string; mode:number; linkTarget:string|null; digest:string|null};

async function snapshotTree(dir:string):Promise<TreeEntry[]> {
  const entries:TreeEntry[] = [];
  async function walk(current:string) {
    for (const entry of await readdir(current, {withFileTypes: true})) {
      const full = join(current, entry.name);
      const rel = relative(dir, full);
      const st = await lstat(full);
      if (st.isSymbolicLink()) {
        entries.push({path: rel, mode: st.mode, linkTarget: await readlink(full), digest: null});
      } else if (st.isDirectory()) {
        entries.push({path: rel, mode: st.mode, linkTarget: null, digest: null});
        await walk(full);
      } else if (st.isFile()) {
        entries.push({path: rel, mode: st.mode, linkTarget: null, digest: sha256(await readFile(full))});
      }
    }
  }
  await walk(dir);
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function assertBackupFirstFix(fix:string, refPath:string, installedPath:string) {
  assert.ok(fix.startsWith('test ! -e ') && fix.includes(' && test ! -L ') && fix.includes(' && mv '), `expected mv backup first, got: ${fix}`);
  assert.ok(fix.includes(`'${installedPath}'`), `expected quoted installed path in fix: ${fix}`);
  assert.ok(fix.includes(`'${installedPath}.bak'`), `expected quoted .bak path in fix: ${fix}`);
  assert.ok(fix.includes(`&& cp '${refPath}' '${installedPath}'`), `expected quoted cp after mv in fix: ${fix}`);
}

test('equal', async (t) => {
  const f = await fixture();
  t.after(() => rm(f.base, {recursive: true, force: true}));
  await writeFile(f.installedBuilder, SOURCE_BUILDER, {mode: 0o755});

  const report = await auditHarness(f.root, f.opts);
  assert.deepEqual(report.findings, []);
  assert.equal(formatAudit(report), '');
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.hosts.length, 5);
});

test('stale', async (t) => {
  const f = await fixture();
  t.after(() => rm(f.base, {recursive: true, force: true}));
  await writeFile(f.installedBuilder, STALE_BUILDER, {mode: 0o755});

  // Explicit source path
  const report = await auditHarness(f.root, f.opts);
  assert.equal(report.findings.length, 1);
  const finding = report.findings[0];
  assert.equal(finding.scope, 'host');
  assert.equal(finding.target, 'md-view.sh');
  assert.equal(finding.code, 'builder-stale');
  assert.equal(finding.expected, sha256(SOURCE_BUILDER));
  assert.equal(finding.actual, sha256(STALE_BUILDER));
  assert.notEqual(finding.expected, finding.actual);
  assertBackupFirstFix(finding.fix, f.sourceBuilder, f.installedBuilder);

  const text = formatAudit(report);
  assert.match(text, /builder-stale/);
  assert.match(text, /fix:/);
  assert.ok(!text.includes('SYNTHETIC-BUILDER-CONTENT'));
  assert.ok(!JSON.stringify(report).includes('SYNTHETIC-BUILDER-CONTENT'));

  // Default source path (no options.source) through auditHarness and real CLI
  const realExpected = sha256(await readFile(REAL_BUILDER));
  const defaultReport = await auditHarness(f.root, {home: f.home});
  const defaultBuilderFindings = defaultReport.findings.filter((x) => x.target === 'md-view.sh');
  assert.equal(defaultBuilderFindings.length, 1);
  assert.equal(defaultBuilderFindings[0].code, 'builder-stale');
  assert.equal(defaultBuilderFindings[0].expected, realExpected);
  assert.equal(defaultBuilderFindings[0].actual, sha256(STALE_BUILDER));
  assertBackupFirstFix(defaultBuilderFindings[0].fix, REAL_BUILDER, f.installedBuilder);

  const cliEnv:Record<string, string|undefined> = {...process.env, HOME: f.home};
  delete cliEnv.CLAUDE_CONFIG_DIR;
  delete cliEnv.CODEX_HOME;
  delete cliEnv.HARNESS_ROOT;
  const cliResult = spawnSync(
    process.execPath,
    ['--experimental-strip-types', CLI_PATH, '--root', f.root, 'audit', '--json'],
    {env: cliEnv, encoding: 'utf8'},
  );
  assert.equal(cliResult.status, 1, cliResult.stderr);
  const cliReport = JSON.parse(cliResult.stdout);
  const cliBuilderFindings = cliReport.findings.filter((x:{target:string}) => x.target === 'md-view.sh');
  assert.equal(cliBuilderFindings.length, 1);
  assert.equal(cliBuilderFindings[0].code, 'builder-stale');
  assert.equal(cliBuilderFindings[0].expected, realExpected);
  assert.equal(cliBuilderFindings[0].actual, sha256(STALE_BUILDER));
});

test('missing', async (t) => {
  const f = await fixture();
  t.after(() => rm(f.base, {recursive: true, force: true}));

  // Absent installed builder stays quiet (D2)
  const report = await auditHarness(f.root, f.opts);
  assert.deepEqual(report.findings, []);
  assert.equal(formatAudit(report), '');
  assert.equal(report.hosts.length, 5);
  assert.ok(report.hosts.every((h) => h.configurationVerified));

  // Absent reference builder also stays quiet even if an installed copy exists
  await rm(f.sourceBuilder, {force: true});
  await writeFile(f.installedBuilder, STALE_BUILDER, {mode: 0o755});
  const noRefReport = await auditHarness(f.root, f.opts);
  assert.deepEqual(noRefReport.findings, []);
});

test('symlink', async (t) => {
  // 1. Symlink to a private synthetic sentinel file
  const f = await fixture();
  t.after(() => rm(f.base, {recursive: true, force: true}));
  const privateTarget = join(f.base, 'private-sentinel-file.txt');
  await writeFile(privateTarget, SENTINEL_SECRET, {mode: 0o600});
  await symlink(privateTarget, f.installedBuilder);

  const report = await auditHarness(f.root, f.opts);
  assert.equal(report.findings.length, 1);
  const finding = report.findings[0];
  assert.equal(finding.scope, 'host');
  assert.equal(finding.target, 'md-view.sh');
  assert.equal(finding.code, 'builder-unsafe');
  assert.equal(finding.expected, sha256(SOURCE_BUILDER));
  assert.equal(finding.actual, 'symlink');
  assertBackupFirstFix(finding.fix, f.sourceBuilder, f.installedBuilder);
  assert.equal(report.hosts.length, 5);

  const serialized = JSON.stringify(report);
  const text = formatAudit(report);
  assert.ok(!serialized.includes(SENTINEL_SECRET));
  assert.ok(!text.includes(SENTINEL_SECRET));
  assert.ok(!serialized.includes('private-sentinel-file.txt'));
  assert.ok(!text.includes('private-sentinel-file.txt'));

  // 2. Directory in place of installed builder -> builder-unsafe, other checks intact
  await rm(f.installedBuilder, {force: true});
  await mkdir(f.installedBuilder);
  await writeFile(join(f.home, '.claude', 'CLAUDE.md'), '<!-- BEGIN AGENTIC HARNESS -->\nedited\n<!-- END AGENTIC HARNESS -->\n');

  const dirReport = await auditHarness(f.root, f.opts);
  const dirBuilder = dirReport.findings.find((x) => x.target === 'md-view.sh');
  assert.ok(dirBuilder, 'expected builder-unsafe finding for directory');
  assert.equal(dirBuilder.code, 'builder-unsafe');
  assert.equal(dirBuilder.actual, 'directory');
  assertBackupFirstFix(dirBuilder.fix, f.sourceBuilder, f.installedBuilder);
  assert.ok(dirReport.findings.some((x) => x.target === 'claude' && x.code === 'host-drift'), 'other host findings must stay intact');
  assert.equal(dirReport.skills.length, 1);

  // 3. Unreadable regular file (chmod 000) -> builder-unsafe, other checks intact, no sentinel leaked
  await rm(f.installedBuilder, {recursive: true, force: true});
  await writeFile(f.installedBuilder, SENTINEL_SECRET, {mode: 0o600});
  await chmod(f.installedBuilder, 0o000);
  try {
    const unreadReport = await auditHarness(f.root, f.opts);
    const unreadBuilder = unreadReport.findings.find((x) => x.target === 'md-view.sh');
    assert.ok(unreadBuilder, 'expected builder-unsafe finding for unreadable file');
    assert.equal(unreadBuilder.code, 'builder-unsafe');
    assert.equal(unreadBuilder.actual, 'unreadable');
    assertBackupFirstFix(unreadBuilder.fix, f.sourceBuilder, f.installedBuilder);
    assert.ok(unreadReport.findings.some((x) => x.target === 'claude' && x.code === 'host-drift'), 'other host findings must stay intact');
    assert.equal(unreadReport.skills.length, 1);
    assert.ok(!JSON.stringify(unreadReport).includes(SENTINEL_SECRET));
    assert.ok(!formatAudit(unreadReport).includes(SENTINEL_SECRET));
  } finally {
    await chmod(f.installedBuilder, 0o644);
  }
});

test('repeat', async (t) => {
  const f = await fixture();
  t.after(() => rm(f.base, {recursive: true, force: true}));
  await writeFile(f.installedBuilder, STALE_BUILDER, {mode: 0o755});

  const sourceBefore = await snapshotTree(f.sourceRoot);
  const homeBefore = await snapshotTree(f.home);

  const first = await auditHarness(f.root, f.opts);
  const second = await auditHarness(f.root, f.opts);

  const sourceAfter = await snapshotTree(f.sourceRoot);
  const homeAfter = await snapshotTree(f.home);

  assert.deepEqual(sourceAfter, sourceBefore);
  assert.deepEqual(homeAfter, homeBefore);

  const {checkedAt: _c1, ...normFirst} = first;
  const {checkedAt: _c2, ...normSecond} = second;
  assert.deepEqual(normSecond, normFirst);
  assert.equal(first.findings.length, 1);
  assert.equal(first.findings[0].code, 'builder-stale');
  assert.ok(!JSON.stringify(first).includes('SYNTHETIC-BUILDER-CONTENT'));
});
