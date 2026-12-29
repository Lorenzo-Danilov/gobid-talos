--!strict

export type Task = {
	id: string,
	title: string,
	factory: string,
	workflow: string,
	step: string,
	brief: string,
	state: { is: string, role: string?, wait: { why: string, about: string? }? },
	notes: { { from: string, text: string } },
}
export type Row = { id: string, project: string, chat: string?, saved: string, task: Task, at: number, moved: number, n: number }
export type Line = { kind: string, text: string }

local HARNESS = "talos"
local CHECK_SECONDS = 30
local MISSES = 2
local LOOK_MS = 2500
local REPLY_TRIES = 6
local REPLY_WAIT_MS = 700

local HEARS: { [string]: boolean } = { question = true, failed = true, unclear = true, in_chat = true }
local BUSY: { [string]: boolean } = { working = true, connecting = true, waiting = true, input = true }

return function(zeron: any): any
	local M = {}
	M.rows = ui.state("factory.rows", {} :: { [string]: Row })
	M.trouble = ui.state("factory.trouble", nil :: string?)
	M.brain = ui.state("factory.brain", {} :: { [string]: { string } })
	M.rules = require("./rules")(zeron)
	M.turns = {} :: { (event: any) -> () }
	M.reads = {} :: { (row: Row, told: any) -> () }
	M.live = ui.state("factory.live", {} :: { [string]: { lines: { Line }, screen: any } })

	local pumping: { [string]: boolean } = {}
	local again: { [string]: boolean } = {}
	local missed: { [string]: number } = {}
	local made = 0

	function M.ask(request: any): any
		return ui.call("plugin.software-factory.factory", request)
	end

	function M.look(chat: string): any
		return ui.call("plugin.software-factory.look", { chat = chat })
	end

	function M.path(project: string): string?
		local found = zeron.projects()[project]
		return if found and found.here ~= false then found.path else nil
	end

	local function warn(why: any)
		M.trouble:set(tostring(why))
	end
	M.warn = warn

	local function put(row: Row)
		M.rows:set_key({ row.id }, row)
		zeron.db
			.exec("INSERT OR REPLACE INTO tasks (id, project, chat, task, at, moved, n) VALUES (?, ?, ?, ?, ?, ?, ?)", {
				row.id,
				row.project,
				row.chat or "",
				row.saved,
				row.at,
				row.moved,
				row.n,
			})
			:after(nil, warn)
	end

	local function tell(row: Row, was: Row?)
		if row.task.state.is ~= "needs_person" or (was and was.task.state.is == "needs_person") then
			return
		end
		if not M.rules.get().tell then
			return
		end
		zeron.notify({ title = zeron.s("needs.title"), body = row.task.title, session = row.chat }):after(nil, print)
	end

	local function moved(row: Row, answer: any, chat: string?): Row
		local now: Row = {
			id = row.id,
			project = row.project,
			chat = chat or row.chat,
			saved = answer.saved,
			task = answer.task,
			at = row.at,
			moved = os.time(),
			n = row.n,
		}
		if M.rows:peek()[row.id] then
			put(now)
			tell(now, row)
		end
		return now
	end

	local function change(row: Row, what: any): any
		return M.ask({ op = "move", path = M.path(row.project), task = row.saved, change = what }):await()
	end

	local function failed(row: Row, why: any)
		local ok, answer = pcall(change, row, { ["do"] = "fail", why = tostring(why) })
		if ok then
			moved(row, answer)
		else
			warn(answer)
		end
	end

	local function new_chat(row: { project: string }, prompt: string, model: string?, harness: string?): any
		local asked = { prompt = prompt, project = row.project, harness = harness or HARNESS, model = model }
		local ok, answer = pcall(function(): any
			return zeron.new_chat(asked):await()
		end)
		if ok then
			return answer
		end
		if model and zeron.reason(answer) == "not_found" then
			return new_chat(row, prompt, nil, harness)
		end
		error(answer, 0)
	end
	M.new_chat = new_chat

	local function start(row: Row)
		local begun = change(row, { ["do"] = "start" })
		local working = moved(row, begun)
		local ok, answer = pcall(new_chat, working, begun.prompt, begun.model, begun.harness)
		if not ok then
			failed(working, answer)
			return
		end
		local now = M.rows:peek()[row.id]
		if now then
			put({ id = now.id, project = now.project, chat = answer.chat, saved = now.saved, task = now.task, at = now.at, moved = now.moved, n = now.n })
		end
	end

	local function of(project: string, rows: { [string]: Row }?): { Row }
		local list: { Row } = {}
		for _, row in rows or M.rows:peek() do
			if row.project == project then
				table.insert(list, row)
			end
		end
		table.sort(list, function(a, b)
			return if a.at == b.at then a.id < b.id else a.at < b.at
		end)
		return list
	end
	M.of = of

	function M.saved(project: string): { string }
		local list = {}
		for _, row in of(project) do
			table.insert(list, row.saved)
		end
		return list
	end

	local function round(project: string)
		local path = M.path(project)
		local saved = M.saved(project)
		if not path or #saved == 0 then
			return
		end
		local due = M.ask({ op = "due", path = path, tasks = saved, most = M.rules.most() }):await()
		for _, id in due.start do
			local row = M.rows:peek()[id]
			if row and row.task.state.is == "ready" then
				start(row)
			end
		end
	end

	function M.pump(project: string)
		if pumping[project] then
			again[project] = true
			return
		end
		pumping[project] = true
		ui.task(function()
			repeat
				again[project] = nil
				local ok, why = pcall(round, project)
				if not ok then
					warn(why)
				end
			until not again[project]
			pumping[project] = nil
		end)
	end

	local function act(id: string, what: (row: Row) -> ())
		ui.task(function()
			local row = M.rows:peek()[id]
			if not row then
				return
			end
			local ok, why = pcall(what, row)
			if ok then
				M.trouble:set(nil)
			else
				warn(why)
			end
			M.pump(row.project)
		end)
	end

	function M.create(asked: { project: string, factory: string, workflow: string, title: string, brief: string })
		ui.task(function()
			made += 1
			local at = os.time()
			local id = `{at}-{made}-{math.random(100000, 999999)}`
			local ok, answer = pcall(function(): any
				return M.ask({
					op = "new",
					path = M.path(asked.project),
					factory = asked.factory,
					workflow = asked.workflow,
					id = id,
					title = asked.title,
					brief = asked.brief,
				}):await()
			end)
			if not ok then
				warn(answer)
				return
			end
			local n = 0
			for _, other in of(asked.project) do
				n = math.max(n, other.n)
			end
			local row: Row = { n = n + 1, id = id, project = asked.project, chat = nil, saved = answer.saved, task = answer.task, at = at, moved = at }
			put(row)
			M.pump(asked.project)
		end)
	end

	function M.resume(id: string, note: string)
		act(id, function(row)
			local answer = change(row, { ["do"] = "resume", note = note })
			local now = moved(row, answer)
			if not answer.say then
				return
			end
			local ok, why = pcall(function(): any
				return zeron.send_message({ chat = row.chat or "", text = answer.say }):await()
			end)
			if not ok then
				failed(now, why)
			end
		end)
	end

	function M.decide(id: string, to: any, note: string)
		act(id, function(row)
			moved(row, change(row, { ["do"] = "decide", to = to, note = note }))
		end)
	end

	function M.remove(id: string)
		local rows = table.clone(M.rows:peek())
		local row = rows[id]
		rows[id] = nil
		M.rows:set(rows)
		zeron.db.exec("DELETE FROM tasks WHERE id = ?", { id }):after(function()
			if row then
				M.pump(row.project)
			end
		end, warn)
	end

	function M.open_chat(id: string)
		local row = M.rows:peek()[id]
		if row and row.chat then
			zeron.open({ session = row.chat })
		end
	end

	local function talks(row: Row): boolean
		local state = row.task.state
		return state.is == "working" or (state.is == "needs_person" and state.wait ~= nil and state.wait.why == "in_chat")
	end

	local function hears(row: Row): boolean
		local state = row.task.state
		return state.is == "working" or (state.is == "needs_person" and state.wait ~= nil and HEARS[state.wait.why] == true)
	end

	local function by_chat(chat: string?): Row?
		for _, row in M.rows:peek() do
			if chat and row.chat == chat then
				return row
			end
		end
		return nil
	end

	local function read_reply(chat: string): string
		for try = 1, REPLY_TRIES do
			local ok, told = pcall(function(): any
				return M.look(chat):await()
			end)
			if ok and not told.writing and told.reply ~= "" then
				return told.reply
			end
			if try < REPLY_TRIES then
				ui.sleep(REPLY_WAIT_MS):await()
			end
		end
		return ""
	end

	local function settle(row: Row, said: any)
		if not hears(row) then
			return
		end
		ui.task(function()
			local reply = if type(said) == "string" and said ~= "" then said else read_reply(row.chat or "")
			local now = M.rows:peek()[row.id]
			if not now or now.chat ~= row.chat then
				return
			end
			if talks(now) or (reply ~= "" and hears(now)) then
				act(row.id, function(live)
					moved(live, change(live, { ["do"] = "reply", text = reply }))
				end)
			end
		end)
	end

	local function read(row: Row, told: any)
		for _, run in M.reads do
			run(row, told)
		end
	end

	local function ended(event: any)
		local row = by_chat(event.chat)
		if not row then
			for _, run in M.turns do
				run(event)
			end
			return
		end
		M.look(event.chat):after(function(told: any)
			read(row, told)
		end, function() end)
		missed[row.id] = nil
		if event.outcome == "completed" then
			settle(row, event.reply)
		elseif talks(row) then
			act(row.id, function(now)
				failed(now, zeron.s(`outcome.{if event.outcome == "limited" or event.outcome == "interrupted" then event.outcome else "errored"}`))
			end)
		end
	end

	local function listen()
		zeron.on("turn.finished", ended)
		zeron.on("chat.awaiting_input", function(event)
			local row = by_chat(event.chat)
			if row and row.task.state.is == "working" then
				act(row.id, function(now)
					moved(now, change(now, { ["do"] = "asked_in_chat" }))
				end)
			end
		end)
		zeron.on("chat.input_answered", function(event)
			local row = by_chat(event.chat)
			if row and row.task.state.is == "needs_person" and talks(row) then
				act(row.id, function(now)
					moved(now, change(now, { ["do"] = "answered_in_chat" }))
				end)
			end
		end)
	end

	function M.check()
		local sessions = zeron.sessions()
		for id, row in M.rows:peek() do
			local session = if row.chat then sessions[row.chat] else nil
			if not talks(row) or (session and BUSY[session.status or ""]) then
				missed[id] = nil
				continue
			end
			missed[id] = (missed[id] or 0) + 1
			if missed[id] >= MISSES and M.path(row.project) then
				missed[id] = nil
				act(id, function(now)
					failed(now, zeron.s("outcome.lost"))
				end)
			end
		end
	end

	local function glance()
		for _, row in M.rows:peek() do
			local chat = row.chat
			if chat and row.task.state.is == "working" then
				M.look(chat):after(function(told: any)
					M.live:set_key({ chat }, { lines = told.lines, screen = told.screen })
					read(row, told)
				end, function() end)
			end
		end
	end

	function M.watch(): () -> ()
		ui.after(0, glance)
		return ui.every(LOOK_MS, glance)
	end

	local function pump_all()
		local projects: { [string]: boolean } = {}
		for _, row in M.rows:peek() do
			projects[row.project] = true
		end
		for project in projects do
			M.pump(project)
		end
	end

	M.pump_all = pump_all

	function M.begin()
		ui.task(function()
			local ok, rows = pcall(function(): any
				zeron.db
					.exec("CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, project TEXT NOT NULL, chat TEXT NOT NULL, task TEXT NOT NULL, at INTEGER NOT NULL, moved INTEGER NOT NULL, n INTEGER NOT NULL)")
					:await()
				return zeron.db.query("SELECT id, project, chat, task, at, moved, n FROM tasks"):await()
			end)
			if not ok then
				warn(rows)
				return
			end
			local known = table.clone(M.rows:peek())
			for _, row in rows do
				known[row.id] = {
					id = row.id,
					project = row.project,
					chat = if row.chat ~= "" then row.chat else nil,
					saved = row.task,
					task = ui.json.decode(row.task),
					at = row.at,
					moved = row.moved,
					n = row.n,
				}
			end
			M.rows:set(known)
			listen()
			pump_all()
			zeron.every(CHECK_SECONDS, function()
				M.check()
				pump_all()
			end)
		end)
	end

	return M
end
