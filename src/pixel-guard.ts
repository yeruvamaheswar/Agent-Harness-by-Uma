// Pixel guard (opt-in tune feature pixel-guard): image tool results stay out of the lead session. A subagent takes and judges
// the screenshots and returns text. Claude Code sets agent_id in hook input only inside a subagent (probe 2026-12-15).
export type HookInput={tool_name?:string;tool_input?:{file_path?:unknown};agent_id?:string};
export type Decision={deny:false}|{deny:true;reason:string};
export const IMAGE_FILE=/\.(png|jpe?g|gif|webp|bmp|tiff?|heic)$/i;
// Tools whose results carry images. html_preview stays allowed: the policy shows diagrams with html_preview, then html_render.
export const PIXEL_TOOL=/^(mcp__computer-use__.+|mcp__t3-code__(preview_snapshot|device_screenshot)|mcp__Claude_Browser__(computer|browser_batch)|mcp__Claude_Code_iOS_Simulator__.+|.*[Ss]creenshot.*)$/;
// The settings matcher: Read plus every PIXEL_TOOL name, so the hook starts only for tools it may deny.
export const PIXEL_MATCHER='^(Read|mcp__computer-use__.+|mcp__t3-code__(preview_snapshot|device_screenshot)|mcp__Claude_Browser__(computer|browser_batch)|mcp__Claude_Code_iOS_Simulator__.+|.*[Ss]creenshot.*)$';
// Images the user attached in T3 Code are part of the request, so the lead may read them.
const USER_ATTACHMENT='/.t3/userdata/attachments/';
export const REASON='Pixel guard (harness tune feature pixel-guard): image results stay out of the lead context. Start a subagent with the Agent tool to take and judge the image, and have it return a verdict, the failing states, and the image paths. Do not turn the guard off yourself; only the user does that (harness tune uninstall claude).';
export function pixelDecision(input:HookInput):Decision {
  if(input.agent_id)return {deny:false};
  const tool=input.tool_name??'';
  if(tool==='Read'){
    const path=typeof input.tool_input?.file_path==='string'?input.tool_input.file_path:'';
    return IMAGE_FILE.test(path)&&!path.includes(USER_ATTACHMENT)?{deny:true,reason:REASON}:{deny:false};
  }
  return PIXEL_TOOL.test(tool)?{deny:true,reason:REASON}:{deny:false};
}
export function hookOutput(d:Decision):string|undefined {
  return d.deny?JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:d.reason}}):undefined;
}
