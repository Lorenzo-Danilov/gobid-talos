import {projectNextSteps, type NextSteps} from "../core/next-step.js";
const escaped = (text: string) => text.replace(/[\\`*_\[\]()<>#]/g, "\\$&");
export function nextStepsMarkdown(steps: NextSteps): string {
  return [`**Talos · ${escaped(steps.badge)}**`, escaped(steps.question),
    ...steps.hint ? [escaped(steps.hint)] : [],
    ...steps.options.map(option => `[${escaped(option.label)}](talos-next:${encodeURIComponent(option.prompt).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16))})`)].join("\n\n");
}
export function projectNextStepsMarkdown(text: string): string {
  const projected = projectNextSteps(text);
  return [projected.text, ...projected.steps.map(nextStepsMarkdown)].filter(Boolean).join("\n\n");
}
