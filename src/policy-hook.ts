// Grok Build (Cursor) runs this as a sessionStart hook. It reads the active release at each start, so activate reaches Grok Build with no reinstall and no paste.
import { current, render } from './core.ts';
import { harnessRoot } from './env.ts';

const release=await current(harnessRoot(process.argv.slice(2)));
console.log(JSON.stringify({additional_context:render(release)['cursor/user-rules.md']}));
