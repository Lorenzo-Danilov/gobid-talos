--!strict

export type Who = { project: string, factory: string, role: string }
export type Talk = { key: string, project: string, factory: string, role: string, chat: string, last: string, at: number, seen: number }

local LOOK_MS = 2500
local TRIES = 6
local TRY_MS = 700
local SAME = 200
local SNIPPET = 120
local ASKS: { [string]: boolean } = { waiting = true, input = true }
local BUSY: { [string]: boolean } = { working = true, connecting = true }

return function(zeron: any, Runner: any, Shelf: any): any
	local M = {}
	M.talks = ui.state("factory.talks", {} :: { [string]: Talk })
	M.heard = ui.state("factory.heard", {} :: { [string]: any })
	M.pending = ui.state("factory.pending", {} :: { [string]: string })
	M.resting = ui.state("factory.resting", {} :: { [string]: boolean })
	M.watching = ui.state("factory.watching", nil :: string?)

	function M.key(who: Who): string
		return `{who.project}/{who.factory}/{who.role}`
	end

	local function without(state: any, key: string)
		if state:peek()[key] ~= nil then
			local rest = table.clone(state:peek())
			rest[key] = nil
			state:set(rest)
		end
	end

	local function put(talk: Talk)
		M.talks:set_key({ talk.key }, talk)
		zeron.db
			.exec("INSERT OR REPLACE INTO talks (key, project, factory, role, chat, last, at, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", {
				talk.key,
				talk.project,
				talk.factory,
				talk.role,
				talk.chat,
				talk.last,
				talk.at,
				talk.seen,
			})
			:after(nil, Runner.warn)
	end

	local function change(key: string, more: { [string]: any })
		local was = M.talks:peek()[key]
		if was then
			local now = table.clone(was) :: any
			for name, value in more do
				now[name] = value
			end
			put(now)
		end
	end

	local function snippet(text: string): string
		for line in string.gmatch(text, "[^\n]+") do
			local plain = string.gsub(string.gsub(line, "[#*`_>]", ""), "^%s+", "")
			if plain ~= "" and string.sub(plain, 1, 9) ~= "[factory:" then
				local stop = utf8.offset(plain, SNIPPET)
				return if stop then string.sub(plain, 1, stop - 1) .. "…" else plain
			end
		end
		return ""
	end

	function M.status(key: string): string
		if M.pending:get()[key] then
			return "busy"
		end
		local talk = M.talks:get()[key]
		if not talk or talk.chat == "" or M.resting:get()[key] then
			return "idle"
		end
		local session = zeron.sessions()[talk.chat]
		local now = if session then session.status or "" else ""
		return if ASKS[now] then "asks" elseif BUSY[now] then "busy" else "idle"
	end

	function M.said(key: string): { any }
		local talk = M.talks:get()[key]
		local told = if talk then M.heard:get()[talk.chat] else nil
		local out = table.clone(if told then told.talk or {} else {})
		local waits = M.pending:get()[key]
		if waits then
			table.insert(out, { from = "person", text = waits })
		end
		return out
	end

	function M.line(key: string): any
		local talk = M.talks:get()[key]
		local told = if talk then M.heard:get()[talk.chat] else nil
		local lines = if told then told.lines or {} else {}
		return lines[#lines]
	end

	local function hear(key: string): any
		local talk = M.talks:peek()[key]
		if not talk or talk.chat == "" then
			return nil
		end
		local told = Runner.look(talk.chat):await()
		M.heard:set_key({ talk.chat }, told)
		local waits, said = M.pending:peek()[key], told.talk or {}
		for i = #said, 1, -1 do
			if waits and said[i].from == "person" then
				if string.sub(said[i].text, 1, SAME) == string.sub(waits, 1, SAME) then
					without(M.pending, key)
				end
				break
			end
		end
		Shelf.note({ project = talk.project, factory = talk.factory, role = talk.role, chat = talk.chat, title = "" }, told.made)
		return told
	end

	local function finish(key: string)
		ui.task(function()
			local reply = ""
			for try = 1, TRIES do
				local ok, told = pcall(hear, key)
				if ok and told and not told.writing and told.reply ~= "" then
					reply = told.reply
					break
				end
				if try < TRIES then
					ui.sleep(TRY_MS):await()
				end
			end
			without(M.pending, key)
			if reply == "" then
				return
			end
			local talk = M.talks:peek()[key]
			change(key, { last = snippet(reply), at = os.time(), seen = if M.watching:peek() == key then 1 else 0 })
			if talk and string.find(string.lower(reply), "[factory: learned", 1, true) then
				local ok, answer = pcall(function(): any
					return Runner.ask({ op = "learn", path = Runner.path(talk.project), reply = reply }):await()
				end)
				if ok then
					Runner.brain:set(answer.brain)
				else
					Runner.warn(answer)
				end
			end
		end)
	end

	local function deliver(who: Who, text: string): string
		local talk = M.talks:peek()[M.key(who)]
		if talk and talk.chat ~= "" then
			local ok, why = pcall(function(): any
				return zeron.send_message({ chat = talk.chat, text = text }):await()
			end)
			if ok then
				return talk.chat
			elseif zeron.reason(why) ~= "not_found" then
				error(why, 0)
			end
		end
		local brief = Runner.ask({ op = "brief", path = Runner.path(who.project), factory = who.factory, role = who.role }):await()
		return Runner.new_chat({ project = who.project }, `{brief.prompt}\n\n{text}`, brief.model, brief.harness).chat
	end

	function M.send(who: Who, text: string)
		local key = M.key(who)
		if not string.match(text, "%S") or M.pending:peek()[key] then
			return
		end
		M.pending:set_key({ key }, text)
		ui.task(function()
			local ok, chat = pcall(deliver, who, text)
			if not ok then
				without(M.pending, key)
				Runner.warn(chat)
				return
			end
			without(M.resting, key)
			put({ key = key, project = who.project, factory = who.factory, role = who.role, chat = chat, last = snippet(text), at = os.time(), seen = 1 })
			pcall(hear, key)
		end)
	end

	function M.watch(key: string)
		if M.watching:peek() == key then
			return
		end
		M.watching:set(key)
		local talk = M.talks:peek()[key]
		if talk and talk.seen == 0 then
			change(key, { seen = 1 })
		end
		ui.task(function()
			pcall(hear, key)
		end)
	end

	function M.leave()
		M.watching:set(nil)
	end

	function M.restart(key: string)
		without(M.pending, key)
		change(key, { chat = "", last = "" })
	end

	function M.unseen(project: string?): number
		local n = 0
		for _, talk in M.talks:get() do
			if talk.project == project and (talk.seen == 0 or M.status(talk.key) == "asks") then
				n += 1
			end
		end
		return n
	end

	local function glance()
		for key in M.talks:peek() do
			if M.status(key) ~= "idle" then
				ui.task(function()
					pcall(hear, key)
				end)
			end
		end
	end

	function M.follow(): () -> ()
		return ui.every(LOOK_MS, glance)
	end

	function M.begin()
		table.insert(Runner.turns, function(event: any)
			for key, talk in M.talks:peek() do
				if talk.chat ~= "" and talk.chat == event.chat then
					M.resting:set_key({ key }, true)
					if event.outcome ~= "completed" then
						Runner.warn(zeron.s(`outcome.{if event.outcome == "limited" or event.outcome == "interrupted" then event.outcome else "errored"}`))
					end
					finish(key)
				end
			end
		end)
		ui.task(function()
			local ok, rows = pcall(function(): any
				zeron.db
					.exec("CREATE TABLE IF NOT EXISTS talks (key TEXT PRIMARY KEY, project TEXT NOT NULL, factory TEXT NOT NULL, role TEXT NOT NULL, chat TEXT NOT NULL, last TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL)")
					:await()
				return zeron.db.query("SELECT key, project, factory, role, chat, last, at, seen FROM talks"):await()
			end)
			if not ok then
				Runner.warn(rows)
				return
			end
			local known = table.clone(M.talks:peek())
			for _, talk in rows do
				known[talk.key] = known[talk.key] or talk
			end
			M.talks:set(known)
		end)
	end

	return M
end
