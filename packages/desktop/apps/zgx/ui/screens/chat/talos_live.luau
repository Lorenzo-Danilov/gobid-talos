-- Talos terminals open on this machine, live in Zeron's own chat (apps/zgx/src/talos_live.rs over Talos's
-- `src/live` sockets). A terminal's tab is a chat whose id is `talos-live:<terminal>:<tab>`: the sidebar lists
-- them, the chat page shows them with its transcript and its composer. While one is open this module fills the
-- chat's shared states (`chat.session`, `chat.messages`) from the terminal, and store.luau sends, stops and
-- opens through it instead of the engine.

local ds = require("@ds")
local locale = require("@ds/locale")

local M = {}

M.terminals = ui.state("talos_live_terminals", {} :: { any })
local session = ui.shared("chat.session", nil :: any)
local messages = ui.shared("chat.messages", {} :: { any })
local current = ui.state("talos_live_current", nil :: string?)
-- Per live chat: the terminal project's workflows and the tab's runs (`talos_live.workflows`).
M.catalogs = ui.state("talos_live_workflows", {} :: { [string]: any })
M.sides = ui.state("talos_live_side", {} :: { [string]: any })
M.commands = ui.state("talos_live_commands", {} :: { [string]: { any } })
local without_side: { [string]: boolean } = {}
-- Per live chat, what Zeron itself put in the transcript (a `/workflow` typed here, its card, a list), at the
-- position the transcript had then: the terminal doesn't keep them as messages.
local placed: { [string]: { any } } = {}
local last_len: { [string]: number } = {}

local PREFIX = "talos-live:"
local TICK_MS = 1200
local IDLE_TICKS = 5
local FAST_MS = 400
local workflow_running = false
-- Per live chat: whether a workflow runs in it, and the one the composer's pill shows.
local wf_shown: { [string]: any } = {}
-- Per live chat: the terminal tab's plan as the chat's to-do list.
local plan_of: { [string]: { any } } = {}

local function plan_todos(groups: { any }?): { any }?
	local out = {}
	local many = #(groups or {}) > 1
	for _, g in groups or {} do
		for _, t in g.tasks or {} do
			local state = if t.status == "running" then "doing" elseif t.status == "completed" then "done" else "pending"
			table.insert(out, { id = `plan-{g.title}-{t.id}`, text = if many then `{g.title}: {t.title}` else t.title, state = state })
		end
	end
	return if #out > 0 then out else nil
end
local wf_live: { [string]: boolean } = {}
local LIMIT = 120

function M.id_of(instance: string, tab: string): string
	return `{PREFIX}{instance}:{tab}`
end

-- The terminal and the tab of a live chat's id, nil for any other chat.
function M.parse(id: string?): (string?, string?)
	if type(id) ~= "string" then
		return nil, nil
	end
	local instance, tab = string.match(id, "^talos%-live:([^:]+):(.+)$")
	return instance, tab
end

function M.is_live(id: string?): boolean
	return (M.parse(id)) ~= nil
end

function M.call(id: string, method: string, params: { [string]: any }?): any
	local instance, tab = M.parse(id)
	local text = if params then `live:{method} {ui.json.encode(params)}` else `live:{method}`
	return ui.call("talos_live.workflow_run", { instance = instance, tab = tab, text = text })
end

local function read_side(id: string)
	local instance = M.parse(id)
	if not instance or without_side[instance] then
		return
	end
	M.call(id, "side"):after(function(side: any)
		if type(side) == "table" and side.tab then
			M.sides:set_key(id, side)
		end
	end, function()
		if M.sides:peek()[id] == nil then
			without_side[instance] = true
		end
	end)
end

function M.set_limit(id: string, kind: string, value: number?)
	M.call(id, "limit", { kind = kind, value = value }):after(function(reply: any)
		local side = M.sides:peek()[id]
		if side and type(reply) == "table" and type(reply.limits) == "table" then
			local next_side = table.clone(side)
			next_side.limits = reply.limits
			M.sides:set_key(id, next_side)
		end
	end, function(err: any)
		ds.toast.show { title = locale.s("chat.talos_side.limits.failed"), body = tostring(if type(err) == "table" then err.message else err), tone = "danger" }
	end)
end

local function read_commands(id: string)
	local instance = M.parse(id)
	if not instance or M.commands:peek()[instance] then
		return
	end
	M.call(id, "commands"):after(function(reply: any)
		if type(reply) == "table" and type(reply.commands) == "table" then
			M.commands:set_key(instance, reply.commands)
		end
	end, function() end)
end

function M.current_side(): any
	local id = current:get()
	return if id then M.sides:get()[id] else nil
end

function M.current_id(): string?
	return current:get()
end

local function tabs_of(t: any): { any }
	return if t and t.state and t.state.tabs then t.state.tabs else {}
end

local function find(instance: string?, tab: string?): (any, any)
	for _, t in M.terminals:peek() do
		if t.id == instance then
			for _, each in tabs_of(t) do
				if each.id == tab then
					return t, each
				end
			end
			return t, nil
		end
	end
	return nil, nil
end

function M.running_count(): number
	local n = 0
	for _, t in M.terminals:get() do
		for _, tab in tabs_of(t) do
			if tab.running then
				n += 1
			end
		end
	end
	return n
end

-- Talos's live messages (user, assistant, tool) as the transcript's: a reply carries the tool calls made
-- before it as its activity; while the tab works the last reply shows as working.
local function transcript(list: { any }, running: boolean, model: string?): { any }
	local out = {}
	local tools: { any } = {}
	local function flush(text: string, i: number)
		if text == "" and #tools == 0 then
			return
		end
		table.insert(out, { id = `live-a{i}`, role = "assistant", text = text, copy = text, model = model, tools = if #tools > 0 then tools else nil })
		tools = {}
	end
	for i, m in list do
		local text = m.text or ""
		if m.role == "user" then
			flush("", i)
			-- Pasted images: files on this machine, shown as the message's attachments.
			local attachments = nil
			for _, img in m.images or {} do
				attachments = attachments or {}
				table.insert(attachments, { kind = "image", name = img.name, src = img.path })
			end
			table.insert(out, { id = `live-u{i}`, role = "user", text = text, copy = text, attachments = attachments })
		elseif m.role == "tool" then
			local first = string.match(text, "^[^\n]*") or ""
			local verb = string.match(first, "^(%S+)") or "tool"
			table.insert(tools, { id = `live-t{i}`, kind = "exec", verb = verb, target = string.sub(first, #verb + 2, 160), call = first, copy_command = text })
		else
			flush(text, i)
		end
	end
	flush("", #list + 1)
	if running then
		local last = out[#out]
		if last and last.role == "assistant" then
			last.streaming = true
		else
			table.insert(out, { id = "live-working", role = "assistant", text = "", waiting = "working", model = model })
		end
	end
	return out
end

-- The open live chat's session, as the chat page and the composer read it.
local function fill_session(id: string)
	local instance, tab = M.parse(id)
	local t, each = find(instance, tab)
	if not t then
		session:set({ id = id, state = "missing" })
		return
	end
	local model = if t.state and t.state.model ~= "" then t.state.model else nil
	session:set({
		id = id,
		state = "ready",
		title = if each and each.title ~= "" then each.title else t.folder,
		cwd = t.cwd,
		harness = "talos",
		agent = "talos",
		model = if model then "talos/" .. model else nil,
		model_label = model,
		-- A workflow running from here keeps the chat working: the stop button stops it.
		running = (each ~= nil and each.running == true) or wf_live[id] == true,
		workflow = wf_shown[id],
		todos = plan_of[id],
		live = true,
	})
end

local function last_line(text: string?): string
	local last = ""
	for line in string.gmatch(text or "", "[^\n]+") do
		local l = string.match(line, "^%s*(.-)%s*$") or ""
		if l ~= "" then
			last = l
		end
	end
	return if #last > 120 then string.sub(last, 1, 117) .. "…" else last
end

-- A workflow run's steps as the transcript's workflow block (drawn like the to-do list): the running one with
-- the last line it printed, a failed one with its exit, each with what it printed for its accordion.
local function steps_of(run: any): { any }
	local out = {}
	for i, s in run.steps or {} do
		local state = "pending"
		local note: string? = nil
		if s.state == "succeeded" then
			state = "done"
		elseif s.state == "skipped" then
			state = "done"
			note = s.reason or "skipped"
		elseif s.state == "running" then
			state = "doing"
		elseif s.state == "failed" then
			state = "failed"
			note = if type(s.exit_code) == "number" then `exit {s.exit_code}` else (s.reason or "failed")
		elseif s.state == "stopped" then
			state = "stopped"
			note = s.reason or "stopped"
		end
		if state == "done" and not note and type(s.duration_ms) == "number" then
			note = string.format("%.1f s", s.duration_ms / 1000)
		end
		local output = s.output or ""
		if s.command and s.command ~= "" then
			output = `$ {s.command}\n{output}`
		end
		table.insert(out, { id = `wf-{run.id}-{i}`, name = `{i}. {s.name}`, state = state, last = last_line(s.output), note = note, output = output })
	end
	return out
end

-- A run in the transcript: its workflow block, live while it runs, and a failed step's lines stay in its accordion.
local function block_of(run: any): any
	return {
		id = `live-wf-{run.id}`,
		role = "assistant",
		text = "",
		copy = run.text,
		blocks = {
			{ id = "workflow", kind = "workflow", title = run.workflow, live = run.state == "running", steps = steps_of(run) },
		},
	}
end

-- The run the to-do list shows: one running in the tab, else the last one started from this chat.
local function shown_run(id: string, runs: { any }): any
	for _, r in runs do
		if r.state == "running" then
			return r
		end
	end
	local list = placed[id] or {}
	for i = #list, 1, -1 do
		if list[i].run then
			for _, r in runs do
				if r.id == list[i].run then
					return r
				end
			end
		end
	end
	return nil
end

-- The terminal's transcript with what Zeron placed in it, and the runs still going that the model started.
local function with_workflows(id: string, base: { any }, runs: { any }?): { any }
	last_len[id] = #base
	local by: { [string]: any } = {}
	for _, r in runs or {} do
		by[r.id] = r
	end
	local out = table.clone(base)
	local shown: { [string]: boolean } = {}
	local list = placed[id] or {}
	for i = #list, 1, -1 do
		local p = list[i]
		local entry: any = nil
		if p.run then
			local r = by[p.run]
			if r then
				entry = block_of(r)
				shown[p.run] = true
			end
		elseif p.user then
			entry = { id = `live-zu{i}`, role = "user", text = p.user, copy = p.user }
		elseif p.text then
			entry = { id = `live-zn{i}`, role = "assistant", text = p.text, copy = p.text }
		end
		if entry then
			table.insert(out, math.clamp(p.at + 1, 1, #out + 1), entry)
		end
	end
	-- Runs the terminal's model started: shown while they run, after the transcript.
	for _, r in runs or {} do
		if r.state == "running" and not shown[r.id] then
			table.insert(out, block_of(r))
		end
	end
	return out
end

local function place(id: string, entry: any)
	local list = placed[id] or {}
	entry.at = last_len[id] or 0
	table.insert(list, entry)
	placed[id] = list
end

local function read(id: string)
	local instance, tab = M.parse(id)
	if not instance then
		return
	end
	read_side(id)
	read_commands(id)
	ui.call("talos_live.read", { instance = instance, tab = tab, limit = LIMIT }):after(function(r: any)
		if current:peek() ~= id then
			return
		end
		local t, each = find(instance, tab)
		local model = if t and t.state then t.state.model else nil
		fill_session(id)
		local base = transcript(if r and r.messages then r.messages else {}, each ~= nil and each.running == true, model)
		local function show(runs: { any }?)
			if current:peek() == id then
				messages:set(with_workflows(id, base, runs))
			end
		end
		ui.call("talos_live.workflows", { instance = instance, tab = tab }):after(function(w: any)
			if type(w) ~= "table" then
				return show(nil)
			end
			local now = table.clone(M.catalogs:peek())
			now[id] = w
			M.catalogs:set(now)
			local any = false
			for _, r in w.runs or {} do
				if r.state == "running" then
					any = true
				end
			end
			workflow_running = any
			local run = shown_run(id, w.runs or {})
			wf_live[id] = run ~= nil and run.state == "running"
			plan_of[id] = plan_todos(w.plan)
			wf_shown[id] = if run then { name = run.workflow, live = run.state == "running", steps = steps_of(run) } else nil
			fill_session(id)
			show(w.runs)
		end, function()
			show(nil)
		end)
	end, function() end)
end

-- What `/` offers in a live chat: the terminal project's workflows.
local ONLY_THERE: { [string]: boolean } = { permissions = true, sandbox = true }
local PICKS: { [string]: string } = { model = "model", models = "model", effort = "effort", resume = "resume" }

function M.command_rows(id: string?): { any }
	local w = if id then M.catalogs:get()[id] else nil
	local rows = {
		{ value = "workflow", label = "workflow", detail = locale.s("chat.talos_live.workflow_list"), icon = "command" },
	}
	local taken: { [string]: boolean } = { workflow = true, workflows = true }
	for _, wf in (if type(w) == "table" then w.workflows else nil) or {} do
		local detail = wf.description or ""
		if wf.last then
			detail = `{detail} · {wf.last}`
		end
		table.insert(rows, { value = `workflow:{wf.name}`, label = `workflow:{wf.name}`, detail = if detail ~= "" then detail else nil, icon = "command" })
	end
	local instance = M.parse(id)
	for _, command in (if instance then M.commands:get()[instance] else nil) or {} do
		if not taken[command.name] then
			taken[command.name] = true
			local detail = if ONLY_THERE[command.name] then locale.s("chat.talos_panel.only_there") else command.description
			table.insert(rows, { value = command.name, label = command.name, detail = if detail ~= "" then detail else nil, icon = "command" })
		end
	end
	return rows
end

local function list_text(w: any, runs_only: boolean): string
	if runs_only then
		local parts = {}
		for i, r in (if type(w) == "table" then w.runs else nil) or {} do
			if i > 3 then
				break
			end
			table.insert(parts, "```text\n" .. r.text .. "\n```")
		end
		return if #parts > 0 then table.concat(parts, "\n\n") else locale.s("chat.talos_live.workflow_no_runs")
	end
	local lines = {}
	for _, wf in (if type(w) == "table" then w.workflows else nil) or {} do
		local line = `- \`/workflow:{wf.name}\``
		if wf.description and wf.description ~= "" then
			line ..= ` — {wf.description}`
		end
		if wf.last then
			line ..= ` · {wf.last}`
		end
		table.insert(lines, line)
	end
	if #lines == 0 then
		return locale.s("chat.talos_live.workflow_none")
	end
	return locale.s("chat.talos_live.workflow_title") .. "\n\n" .. table.concat(lines, "\n")
end

function M.refresh()
	ui.call("talos_live.list", {}):after(function(list: any)
		M.terminals:set(list or {})
		local id = current:peek()
		if id then
			read(id)
		end
	end, function() end)
end

local polling = false
-- One poller: every tick while a live chat is open, every few seconds for the sidebar.
local function poll()
	if polling then
		return
	end
	polling = true
	local tick = 0
	M.refresh()
	-- Every FAST_MS while a workflow runs in the open chat (its steps stream), else every TICK_MS.
	local per = TICK_MS // FAST_MS
	ui.every(FAST_MS, function(): boolean
		tick += 1
		if (current:peek() ~= nil and (workflow_running or tick % per == 0)) or tick % (IDLE_TICKS * per) == 0 then
			M.refresh()
		end
		return true
	end)
end

-- store.open's turn for a live chat (or leaving one, with nil).
function M.open(id: string?)
	if not M.is_live(id) then
		current:set(nil)
		return
	end
	current:set(id)
	poll()
	ui.batch(function()
		session:set({ id = id, state = "loading" })
		messages:set({})
	end)
	M.refresh()
end

-- store.send's turn: the composer's message goes to the terminal's tab.
function M.send(req: any): any
	local instance, tab = M.parse(req.session)
	local id = req.session
	local typed = string.match(req.text or "", "^%s*(.-)%s*$") or ""
	-- `/workflow` here works as in Talos's chats, not as the terminal's panel (which Zeron can't drive):
	-- the list, the runs, or a workflow started in the tab with its steps live in a card.
	local bare = typed == "/workflow" or typed == "/workflows"
	local runs = string.match(typed, "^/workflows?%s+runs") ~= nil or string.match(typed, "^/workflows?%s+esecuzioni") ~= nil
	if bare or runs or string.match(typed, "^/workflows?%s+list") or string.match(typed, "^/workflows?%s+elenco") then
		local p = ui.call("talos_live.workflows", { instance = instance, tab = tab })
		p:after(function(w: any)
			place(id, { user = typed })
			place(id, { text = list_text(w, runs) })
			M.refresh()
		end, function()
			place(id, { user = typed })
			place(id, { text = locale.s("chat.talos_live.workflow_unsupported") })
			M.refresh()
		end)
		return p
	end
	if string.match(typed, "^/workflows?[:%s]%S") then
		local p = ui.call("talos_live.workflow_run", { instance = instance, tab = tab, text = typed })
		p:after(function(r: any)
			if type(r) == "table" and r.run then
				place(id, { user = typed })
				place(id, { run = r.run })
			end
			M.refresh()
		end, function(err: any)
			place(id, { user = typed })
			place(id, { text = locale.s("chat.talos_live.workflow_not_started", { error = tostring(err) }) })
			M.refresh()
		end)
		return p
	end
	local command, rest = string.match(typed, "^/([%w][%w%.:_-]*)%s*(.*)$")
	if command and ONLY_THERE[command] then
		place(id, { user = typed })
		place(id, { text = locale.s("chat.talos_panel.only_there_note", { command = `/{command}` }) })
		M.refresh()
		return ui.call("talos_live.list", {})
	end
	if command and rest == "" and PICKS[command] then
		(require :: any)("@app/screens/chat/talos_pick").open(PICKS[command], id)
		return ui.call("talos_live.list", {})
	end
	local p = ui.call("talos_live.send", { instance = instance, tab = tab, text = req.text or "" })
	p:after(function(r: any)
		if command and type(r) == "table" and r.panelOpen then
			(require :: any)("@app/screens/chat/talos_panel").open(id)
		end
		M.refresh()
	end, function(err: any)
		if string.find(tostring(err), "panel is open", 1, true) then
			(require :: any)("@app/screens/chat/talos_panel").open(id)
		end
	end)
	return p
end

function M.run(id: string, line: string)
	M.send({ session = id, text = line })
end

local function go_to(id: string, reply: any)
	local instance = M.parse(id)
	if instance and type(reply) == "table" and type(reply.tab) == "string" then
		ui.call("talos_live.list", {}):after(function(list: any)
			M.terminals:set(list or {});
			(require :: any)("@app/screens/shell/route").open_session(M.id_of(instance, reply.tab))
		end, function() end)
	end
end

function M.resume(id: string, session_id: string)
	M.call(id, "resume", { session_id = session_id }):after(function(reply: any)
		go_to(id, reply)
	end, function(err: any)
		place(id, { text = locale.s("chat.talos_panel.failed", { error = tostring(err) }) })
		M.refresh()
	end)
end

function M.new_chat(instance: string)
	local id = M.id_of(instance, "main")
	M.call(id, "new_chat"):after(function(reply: any)
		go_to(id, reply)
	end, function() end)
end

function M.stop(id: string)
	local instance, tab = M.parse(id)
	ui.call("talos_live.stop", { instance = instance, tab = tab }):after(function()
		M.refresh()
	end, function() end)
end

-- The sidebar's section: every terminal's tabs as chats, a dot while one works; a click opens it in the chat.
function M.SidebarList(): Node
	return ui.component(function(): Node
		poll()
		local route = (require :: any)("@app/screens/shell/route")
		return ui.presence(function(): string
			local parts = { current:get() or "" }
			for _, t in M.terminals:get() do
				for _, tab in tabs_of(t) do
					table.insert(parts, `{t.id}:{tab.id}:{tab.title}:{tab.running}`)
				end
			end
			return table.concat(parts, "|")
		end, function(): Node
			local list = M.terminals:peek()
			if #list == 0 then
				return ui.div {}
			end
			local rows = {
				ui.row {
					w_full = true,
					gap = "$space.2",
					items = "center",
					px = "$space.2",
					pt = "$space.2",
					ui.text { ui.t("chat.talos_live.title"), grow = 1, text_size = "$font.size.xs", color = "$text.tertiary" },
					ui.show(function(): boolean
						return M.running_count() > 0
					end, ds.Badge {
						function(): string
							return locale.s("chat.talos_live.badge_working", { open = #M.terminals:get(), working = M.running_count() })
						end,
						tone = "accent",
						dot = true,
						size = "sm",
					}),
				},
			}
			local open = current:peek()
			for _, t in list do
				for _, tab in tabs_of(t) do
					local id = M.id_of(t.id, tab.id)
					local title = if tab.title ~= "" then tab.title else tab.id
					table.insert(rows, ui.row {
						id = `talos-live-{t.id}-{tab.id}`,
						role = "button",
						focusable = true,
						cursor = "pointer",
						label = title,
						w_full = true,
						gap = "$space.2",
						items = "center",
						px = "$space.2",
						py = ui.raw(6, "a row of the list"),
						rounded = "$radius.lg",
						bg = if open == id then "$zeron.settings.rule" else nil,
						hover = { bg = "$zeron.settings.rule" },
						on_click = function()
							route.open_session(id)
						end,
						ds.Icon { name = "terminal", size = 14, color = if tab.running then "$zeron.tone.accent.ink" else "$text.tertiary" },
						ui.text { title, literal = true, grow = 1, min_w = 0, truncate = true, text_size = "$font.size.sm", color = "$text.primary" },
						ui.text { t.folder, literal = true, shrink = 0, truncate = true, max_w = ui.raw(90, "the terminal's folder"), text_size = "$font.size.xs", color = "$text.tertiary" },
					})
				end
			end
			return ui.column { id = "talos-live-list", w_full = true, gap = 0, table.unpack(rows) }
		end, { w_full = true })
	end)({})
end

-- `/talos`: opens a working tab (else the most recent terminal's) in the chat.
function M.show()
	poll()
	local route = (require :: any)("@app/screens/shell/route")
	for _, t in M.terminals:peek() do
		for _, tab in tabs_of(t) do
			if tab.running then
				route.open_session(M.id_of(t.id, tab.id))
				return
			end
		end
	end
	local first = M.terminals:peek()[1]
	if first and first.state then
		route.open_session(M.id_of(first.id, first.state.viewed))
	end
end

return M
