import { effectiveToolName } from "./effort.js";
import type { ToolCallPart, ToolResultPart } from "./types.js";

export const EXECUTION_GUIDANCE = `Efficient execution
- Before editing, read applicable project instructions and nearby code. Match the existing
  language, formatting, naming, components and architecture; reuse the project's abstractions.
  Keep changes focused and preserve the conventions of the surrounding files.
- Determine whether the user wants advice, an explanation, instructions for manual work, or
  actual execution. Advice and manual instructions are fulfilled by the response; do not run
  their example scripts or perform the user's setup. A todo list does not grant authorization.
  Before continuing after an error, check whether further agent action is needed and authorized.
  Stop when the request is answered; wait when the next step belongs to the user or needs input.
  Preserve incomplete tasks honestly instead of forcing completion or retrying indefinitely.
- For a small cosmetic change (one button color, label, spacing or font), locate the affected
  component, edit it, then verify the local result. Do not create a plan, delegate, research the
  web, inspect the whole repository or run a global test/build cycle unless evidence requires it.
  Escalate scope only when the actual dependency or failure demands it.
- Decide what evidence is needed for the next decision. Issue independent reads together and
  reuse results that are still valid. Do not spend a model round on each already-decided action.
- Use run_program for known sequences: await dependent edits and plan transitions in order,
  stop on errors, and return a concise summary. Complete a task only after its checks succeed.
- Prepare related replacements in one round. Never edit the same file concurrently. Independent
  edits on distinct files may run together in bounded groups of at most four; await every outcome
  before inspecting the result or starting dependent work. Keep permission gates in place.
- For short checks use foreground bash, or background with its brief initial wait. Use
  background=true with yield_time_ms=0 for persistent servers or work that must detach immediately.
  Collect ready background results together; a running command is not a passed check.
  bash_output waits locally for completion by default (up to 600 s, then it returns the state):
  call it once and omit timeout_seconds; call it again only if it reports the process still running.
  Use wait=false only to inspect a persistent server or diagnose a process; do not poll in a loop.
- Run the relevant integrated checks after the edits. Repeat checks only after changes, failures
  or a concrete unresolved concern; do not duplicate typecheck and build without a reason.
- When parallel work is authorized and worthwhile, start with at most two collaborators on
  concrete disjoint areas, agree on interfaces and acceptance checks, and declare after dependencies.
  The coordinator reviews the combined result. Prefer one agent for small or tightly coupled work.
- Format user-facing responses in readable Markdown: short paragraphs, **bold** key findings,
  lists for steps, tables for comparisons, fenced code with a language, and descriptive links.
  Keep internal planning notation out of ordinary explanations unless the user asks for it.`;

export class ExecutionGuidance {
  private previous = "";
  private readonly reminded = new Set<string>();

  observe(calls: readonly ToolCallPart[], results: readonly ToolResultPart[]): string {
    if (calls.length !== 1 || results.length !== 1 || results[0]?.isError) {
      this.previous = "";
      return "";
    }
    const call = calls[0]!;
    const name = effectiveToolName(call.name, call.input);
    const input = call.name === "tool_invoke" || call.name === "execute" ? call.input["args"] : call.input;
    const path = input && typeof input === "object" ? (input as Record<string, unknown>)["path"] : undefined;
    const pattern = name === "gobidgroup_mark" ? "plan"
      : name === "bash_output" && input && typeof input === "object" && (input as Record<string, unknown>)["kill"] !== true ? "poll"
      : name === "edit_file" && typeof path === "string" ? `edit:${path}` : "";
    const repeated = pattern && pattern === this.previous;
    this.previous = pattern;
    const category = pattern.startsWith("edit:") ? "edit" : pattern;
    if (!repeated || this.reminded.has(category)) return "";
    this.reminded.add(category);
    const program = call.name === "execute" ? "execute with mode=program" : "run_program";
    const advice = category === "plan"
      ? `Group already-decided plan transitions with the next work in ${program}, using sequential await and checking each outcome. Do not mark unverified work completed.`
      : category === "edit"
        ? `Prepare the remaining known edits together. Apply edits to the same file sequentially in ${program}; independent files may be edited concurrently. Await all outcomes.`
        : "Avoid a separate model round for each ready background result. Collect them together with independent work, and use foreground mode for short checks. Confirm the final exit status.";
    return `[Execution efficiency]\n${advice} Keep dependencies, permissions and verification intact.`;
  }
}

export function isSmallPresentationChange(text: string): boolean {
  if (text.length > 240 || /\b(tutt[oaie]|inter[oaie]|ovunque|all|entire|every|refactor|redesign|migra\w*|sicurezza|security|accessibil\w*|architett\w*|continua\w*|riprend\w*|resume|continue|team|parallel\w*|collabor\w*|poi|anche|inoltre|then|also|performance|logic[ae]?|auth\w*|database|comportamento|behavior|api|funzion\w*)\b/i.test(text)) return false;
  return /\b(cambia|modifica|imposta|rinomina|sostituisci|change|set|rename|adjust|update)\b/i.test(text)
    && /\b(colore|color|colour|padding|margine|margin|spaziatura|spacing|font|etichetta|label)\b/i.test(text);
}

export function smallChangeGuidance(text: string): string {
  return isSmallPresentationChange(text)
    ? "[Small presentation change]\nStay on this local edit: locate the component, change it, verify the affected result, and finish concisely. Do not resume an unrelated old plan or start planning, delegation, broad research or global checks without a concrete need. Preserve required project checks."
    : "";
}
