local locale = require("@ds/locale")

local M = {}

export type Chat = {
	id: string,
	instance: string,
	tab: string,
	title: string,
	folder: string,
	state: "ready" | "old" | "failed",
	error: string?,
	schedules: { any },
	workflows: { any },
	request: any?,
}

M.POLL_MS = 2000

function M.call(name: string, arg: any): any
	return ui.call(name, arg)
end

M.chats = ui.state("automations_chats", {} :: { Chat })
M.loaded = ui.state("automations_loaded", false)
M.seen = ui.state("automations_seen", {} :: { [string]: boolean })
M.failed = ui.state("automations_failed", {} :: { [string]: string })

local reading = false

local function list_of(value: any): { any }
	return if type(value) == "table" then value else {}
end

local function places(terminals: any): { Chat }
	local out: { Chat } = {}
	for _, t in list_of(terminals) do
		if type(t.state) == "table" then
			for _, tab in list_of(t.state.tabs) do
				if tab.kind ~= "agent" then
					table.insert(out, {
						id = `{t.id}:{tab.id}`,
						instance = t.id,
						tab = tab.id,
						title = if type(tab.title) == "string" and tab.title ~= "" then tab.title else tab.id,
						folder = t.folder or "",
						state = "ready",
						schedules = {},
						workflows = {},
					})
				end
			end
		end
	end
	return out
end

function M.refresh()
	if reading then
		return
	end
	reading = true
	M.call("talos_live.list", {}):after(function(terminals: any)
		local found = places(terminals)
		local left = #found
		local function done()
			left -= 1
			if left <= 0 then
				reading = false
				ui.batch(function()
					M.chats:set(found)
					M.loaded:set(true)
				end)
			end
		end
		if left == 0 then
			done()
		end
		for _, chat in found do
			M.call("talos_live.schedules", { instance = chat.instance, tab = chat.tab }):after(function(reply: any)
				if type(reply) ~= "table" or reply.unsupported then
					chat.state = "old"
				else
					chat.schedules = list_of(reply.schedules)
					chat.workflows = list_of(reply.workflows)
					chat.request = if type(reply.request) == "table" then reply.request else nil
				end
				done()
			end, function(err: any)
				chat.state = "failed"
				chat.error = tostring(err)
				done()
			end)
		end
	end, function()
		reading = false
		M.loaded:set(true)
	end)
end

function M.waiting(chat: Chat?): boolean
	local request = if chat then chat.request else nil
	return request ~= nil and (request.state == "waiting" or request.state == "asking")
end

function M.busy(instance: string): boolean
	for _, chat in M.chats:get() do
		if chat.instance == instance and M.waiting(chat) then
			return true
		end
	end
	return false
end

local function problem(err: any): string
	local text = tostring(err)
	if string.find(text, "schedule request pending", 1, true) then
		return locale.s("settings.automations.pending")
	end
	return text
end

function M.ask(chat: Chat, params: { [string]: any })
	local sent = table.clone(params)
	sent.instance = chat.instance
	sent.tab = chat.tab
	local function failed(text: string?)
		M.failed:set_key(chat.id, text)
	end
	failed(nil)
	M.call("talos_live.schedule_request", sent):after(function(reply: any)
		if type(reply) == "table" and reply.unsupported then
			failed(locale.s("settings.automations.old.body"))
		end
		M.refresh()
	end, function(err: any)
		failed(problem(err))
		M.refresh()
	end)
end

function M.dismiss(chat: Chat)
	ui.batch(function()
		if chat.request and not M.waiting(chat) then
			M.seen:set_key(chat.request.id, true)
		end
		M.failed:set_key(chat.id, nil)
	end)
end

function M.notice(chat: Chat): (string?, string?)
	local failed = M.failed:get()[chat.id]
	if failed then
		return "failed", failed
	end
	local request = chat.request
	if not request or M.seen:get()[request.id] then
		return nil, nil
	end
	return request.state, request.error
end

return M
