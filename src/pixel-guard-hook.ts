// Claude Code runs this as a PreToolUse hook when the opt-in tune feature pixel-guard is installed. It reads the hook input on
// stdin and prints a deny decision for an image tool in the lead. Bad input is reported on stderr and the tool call goes on:
// a broken guard must not stop work.
import { pixelDecision, hookOutput } from './pixel-guard.ts';

let text='';
for await (const chunk of process.stdin)text+=chunk;
try {
  const out=hookOutput(pixelDecision(JSON.parse(text)));
  if(out)console.log(out);
} catch(e) { console.error(`pixel-guard: ignored unreadable hook input: ${(e as Error).message}`); }
