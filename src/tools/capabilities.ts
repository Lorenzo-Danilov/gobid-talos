export const PROTOCOL_TOOLS: ReadonlySet<string> = new Set(["resolve", "execute"]);
export const NATIVE_CALL_TOOLS: ReadonlySet<string> = new Set(["computer_control", "computer_batch"]);
export const COMPUTER_USE_CONSENT = "Consenti accesso al desktop";

export const BUILTIN_CAPABILITIES: Readonly<Record<string, readonly string[]>> = {
  vault_list: ["vault.list", "secrets.list"], vault_request:["vault.request","secrets.request"], vault_generate:["vault.generate","secrets.generate"], vault_env_import:["vault.import","vault.env","secrets.import"],
  suggest_prompt: ["chat.suggest"], project_instructions: ["project.instructions"],
  read_file: ["files.read", "image.view"], write_file: ["files.write"], edit_file: ["files.edit"],
  grep: ["files.search"], glob: ["files.find"], list_dir: ["files.list"], file_activity: ["files.activity"],
  bash: ["process.run"], bash_output: ["process.observe"], process_monitor: ["process.monitor"], process_stop: ["process.stop"],
  terminal_open: ["terminal.open"], terminal_read: ["terminal.read"], terminal_write: ["terminal.write"], terminal_handover: ["terminal.handover"], terminal_close: ["terminal.close"], wait: ["process.wait"],
  output_page: ["output.read"], recall: ["memory.recall"], session_actions: ["memory.actions", "workspace.actions"], user_profile: ["memory.profile"],
  gobidgroup_plan: ["plan.create"], gobidgroup_mark: ["plan.update"], gobidgroup_status: ["plan.inspect"], gobidgroup_vision: ["plan.vision"],
  gobidgroup_note: ["plan.note"], gobidgroup_addtasks: ["plan.extend"], work_queue: ["plan.queue"],
  ask_user: ["user.ask"], workspace_sessions: ["workspace.sessions"],
  browser_open: ["browser.navigate"], browser_read: ["browser.read"], browser_click: ["browser.click"], browser_type: ["browser.type"], browser_screenshot: ["browser.screenshot"], browser_close: ["browser.close"],
  architecture_map: ["code.architecture"], code_map: ["code.map", "code.wiki"], code_search: ["code.search", "code.outline"], mermaid_render: ["image.diagram", "code.diagram"], web_fetch: ["web.fetch"], web_search: ["web.search"], image_generate: ["image.generate"],
  skill_search: ["skills.search"], skill_load: ["skills.load"], gobidgroup_skill: ["skills.create"],
  skill_create: ["skills.author"], memory_save: ["memory.save"], memory_read: ["memory.read"],
  skill_install: ["skills.install"],
  memory_delete: ["memory.delete"],
  tool_space_set: ["toolspace.set"],
  agent: ["agents.spawn"], send_message: ["agents.send"], list_agents: ["agents.list"], agent_stop: ["agents.stop"],
  team_engage: ["team.engage"], team_say: ["team.send"], team_inbox: ["team.receive"],
  team_wait: ["team.wait"], team_report: ["team.inspect"], market_compare: ["market.compare"],
  ram_plan: ["branches.plan"], ram_status: ["branches.inspect"], ram_take: ["branches.take"],
  ram_submit: ["branches.submit"], ram_ask: ["branches.ask"], ram_judge: ["branches.judge"],
  ram_propose: ["branches.propose"], ram_decide: ["branches.decide"], ram_tell: ["branches.send"],
  ram_hear: ["branches.receive"],
};

export const BUILTIN_CONTINUATIONS: Readonly<Record<string, readonly string[]>> = {
  browser_open: ["browser_read", "browser_click", "browser_type", "browser_screenshot", "browser_close"],
  browser_click: ["browser_read"], browser_type: ["browser_read"],
  bash: ["bash_output", "process_monitor", "process_stop"],
  process_monitor: ["process_stop"], bash_output: ["process_stop"],
  terminal_open: ["terminal_read", "terminal_write", "terminal_handover", "terminal_close"],
  gobidgroup_plan: ["gobidgroup_mark", "gobidgroup_status"], gobidgroup_vision: ["gobidgroup_plan"],
  skill_search: ["skill_load"], team_engage: ["team_say", "team_inbox", "team_report"],
  agent: ["send_message", "list_agents", "agent_stop"],
};

export const COMPACT_TOOL_GUIDANCE = `Tool protocol: resolve and execute
All operation names mentioned elsewhere (bash, read_file, gobidgroup_plan, ask_user, etc.)
are internal tools. Use execute to call them; only tools in the native list can be
called at top level. Interpret the user's language yourself and emit stable capability
IDs; never translate file paths, search patterns or user data to discover a tool.
resolve({capabilities:["process.run","files.edit"]}) returns exact tools, full input
contracts, continuations and a catalog revision. Omit revision on the first resolve;
never guess it or send "latest". Namespace is only needed for inventory; explicit
names/capabilities take precedence. Reuse the returned exact revision and the contracts
until stale_contract; do not resolve again for tools you already know.
Resolution is paginated by limit and schema_budget: repeat the same capabilities/names
(or namespace), set offset=next_offset and pass the returned revision until next_offset
is null. A partial page is useful output, not a failed exploration. Keep each whole
contract you received. If one whole contract needs more budget, apply its retry fields
to the same selection; never guess a missing schema or loop at the same small budget.
Use tools only when the answer requires external facts or an action. For a simple
local fact such as the current time, use one direct call with minimal output;
do not inspect the workspace, enumerate tools or create a program unnecessarily.
Families: chat, files, process, output, plan, memory, user, workspace, code, web, image,
skills, plugins, mcp, hooks, team, branches, market, vault, automation, toolspace. resolve({namespace:"files"}) lists that family's
operations; resolve({namespace:"tools"}) lists all installed tools in pages, including
extensions. resolve({names:["read_file","output_page"]}) gets known names in one call.
Tool map: every catalog tool has a position on named axes (built-ins by default, extension, plugin
and MCP tools automatically). When you do not know the name or capability, search instead of listing
the inventory: resolve({radar:{text:"create refund payment rimborso stripe"}}) matches names and
descriptions and returns the best tools with their contracts; write English keywords plus the user's
words. Add query:{codice:1,ricerca:0.5} to fuse the position on the map; radar:{near:"grep"} finds
neighbours. Axes:
lettura, scrittura, ricerca, file, shell, rete, browser, desktop, piano, memoria, agenti, utente,
estensioni, segreti, automazione, codice, media. toolspace.set corrects a misplaced tool for this project.
Sensitive values belong in the project vault: vault.list inspects names and vault.request opens
a private user panel for passwords, keys and other values. Never ask for secret values in chat.
Use bash/write_file vault_env references to use a saved value without reading it.
Common capabilities: files.read/write/edit/search/find/list, process.run/observe/monitor,
plan.create/update/inspect/note, user.ask, memory.recall, output.read,
memory.save/read/delete (persistent project memory), skills.author/install,
plugins.create/install/manage/list, mcp.add/manage/list and hooks.create/manage/list (add and activate capabilities).
Project workflows (automation.workflow, tool workflow): when the user asks for a workflow or a repeatable
procedure (deploy, release, migration, setup), or you repeat the same commands by hand, save a Talos workflow
with action=create instead of proposing a script, extension or CI pipeline; the user runs and follows it in /workflow.
When it belongs to a skill, keep it inside that package: skill=<name>, or skill_create with workflows.
For one operation: execute({mode:"call",revision,tool:"read_file",args:{path:"src/a.ts"}}).
Prefer call mode for shell scripts and file edits. Use write_file/edit_file for UTF-8
source changes. In Python always specify encoding="utf-8" when reading/writing text.
For sequences, pass payloads in data: execute({mode:"program",revision,data:{path:"src/a.ts"},code:"return await tools.read_file({path:tools.$data.path});"}).
Keep scripts, file content and multiline text in data, never inside JavaScript
string literals; tools.$data contains this invocation's data, default {}.
Programs have tools, state, console and await; state persists per session, return emits
the result. Tools return text; tools.$result(name,args) also returns structuredContent,
content and isError. Keep intermediate data in state and return only useful evidence.
Await dependent writes and approvals sequentially; use bounded Promise.allSettled for
independent work and inspect every outcome. Do not repeat a completed action on error.
Prefer process.run with bash for rg, rg --files and git.
To interrupt your own foreground or background shell, use process.stop (process_stop)
with its shell ID from process_monitor; do not run OS kill commands or restart an intentionally stopped shell.
For long commands that may need intervention, use bash background=true so control returns to you.
For programs that need a keyboard (shells, REPLs, editors, menus, guided sign-ins) use terminal.open, then terminal.write and
terminal.read; terminal.handover lets the user type passwords or codes privately; finish with terminal.close.
Unknown or unavailable
capabilities require catalog inspection or independent work, never invented tool names.
The revision checks catalog freshness, not permission. All existing permission gates
still apply. Tools marked native must be called directly, including for images or
incremental computer control when their contract requires it.`;
