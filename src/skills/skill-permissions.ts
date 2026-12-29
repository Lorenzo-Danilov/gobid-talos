import { currentToolName } from "../core/former-names.js";

const aliases: Readonly<Record<string, string>> = { Bash: "bash", Read: "read_file", Write: "write_file", Edit: "edit_file", Grep: "grep", Glob: "glob", WebFetch: "web_fetch", Agent: "agent" };

export function matchesSkillGrant(grants: readonly string[], action: string, detail: string): boolean {
  return grants.some(grant => {
    const match = /^([A-Za-z_][\w:.-]*)(?:\(([^\r\n]*)\))?$/.exec(grant);
    if (!match || (aliases[match[1]!] ?? currentToolName(match[1]!)) !== currentToolName(action)) return false;
    if (action === "bash" && /[;&|><`\r\n]|\$\(/.test(detail)) return false;
    if (match[2] === undefined) return true;
    const pattern = match[2].replace(/:\*$/, " *");
    const target = action === "write_file" ? detail.replace(/^(?:append|elimina) /, "") : detail;
    const wildcard = (value: string) => new RegExp("^" + value.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "u");
    return pattern.endsWith(" *") && target === pattern.slice(0, -2) || wildcard(pattern).test(target);
  });
}
