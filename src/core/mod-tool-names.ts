export const CC_TOOL_NAMES: Readonly<Record<string, string>> = { bash: "Bash", read_file: "Read", write_file: "Write", edit_file: "Edit", agent: "Agent", skill_invoke: "Skill" };
export const ccToolName = (name: string): string => CC_TOOL_NAMES[name] ?? name;
