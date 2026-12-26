export interface ToolCompressOptions {
  readonly enabled: boolean;
  readonly minChars: number;
  readonly targetChars: number;
}

export function toolCompressOptions(env: NodeJS.ProcessEnv): ToolCompressOptions {
  const flag = (env["TALOS_TOOLOUT_COMPRESS"] ?? "").trim().toLowerCase();
  const enabled = !(flag === "0" || flag === "off" || flag === "false" || flag === "no");
  const min = Number(env["TALOS_TOOLOUT_COMPRESS_MIN"]);
  const target = Number(env["TALOS_TOOLOUT_COMPRESS_TARGET"]);
  return {
    enabled,
    minChars: Number.isFinite(min) && min > 0 ? min : 2000,
    targetChars: Number.isFinite(target) && target > 0 ? target : 6000,
  };
}

export const NO_COMPRESS_TOOLS: ReadonlySet<string> = new Set([
  "read_file",
  "web_fetch",
  "grep",
  "glob",
  "recall",
  "bash_output",
  "output_page",
  "ask_user",
  "image_generate",
  "gobidgroup_plan",
  "gobidgroup_mark",
  "gobidgroup_note",
  "gobidgroup_vision",
  "gobidgroup_skill",
  "gobidgroup_addtasks",
]);

function tryCompressJson(output: string): string | null {
  const trimmed = output.trim();
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

function compressText(output: string, target: number): string {
  const rawLines = output.split("\n");
  const lines: string[] = [];
  let blank = 0;
  for (const line of rawLines) {
    if (line.trim() === "") { blank += 1; if (blank > 1) continue; } else { blank = 0; }
    const prev = lines[lines.length - 1];
    if (prev !== undefined) {
      const m = /^(.*?)(?:  ×(\d+))?$/.exec(prev);
      const prevText = m?.[1] ?? prev;
      if (prevText === line) {
        const n = m?.[2] ? Number(m[2]) + 1 : 2;
        lines[lines.length - 1] = `${line}  ×${n}`;
        continue;
      }
    }
    lines.push(line);
  }
  let text = lines.join("\n");
  if (text.length <= target) return text;
  const headChars = Math.floor(target * 0.6);
  const tailChars = target - headChars;
  const head = text.slice(0, headChars);
  const tail = text.slice(-tailChars);
  const omitted = text.length - headChars - tailChars;
  return `${head}\n…(${omitted} caratteri omessi nel mezzo)…\n${tail}`;
}

export function compressToolOutput(output: string, toolName?: string, opts?: ToolCompressOptions): string {
  const o = opts ?? toolCompressOptions(process.env);
  if (!o.enabled) return output;
  if (toolName && NO_COMPRESS_TOOLS.has(toolName)) return output;
  if (/output_page id="(?:pg|tr)\d+"/.test(output)) return output;
  if (output.length <= o.minChars) return output;

  const json = tryCompressJson(output);
  const compressed = json ?? compressText(output, o.targetChars);
  if (compressed.length >= output.length * 0.9) return output;
  if (json !== null) return json;
  const marker = `\n[output compresso: ${output.length}→${compressed.length} char]`;
  return compressed + marker;
}
