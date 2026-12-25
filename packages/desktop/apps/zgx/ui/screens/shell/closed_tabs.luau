local detached = require("@app/screens/shell/detached")
local keys = require("@app/screens/shell/keys")
local route = require("@app/screens/shell/route")
local sessions = require("@account/sessions")
local splits = require("@app/screens/shell/split")

local M = {}

M.MAX = 25

export type Closed = { tree: any, at: number, focus: string? }

local history = ui.persist("closed_session_tabs", {} :: { Closed })

local function well_formed(node: any): boolean
	if type(node) ~= "table" then
		return false
	end
	if node.kind == "leaf" then
		return type(node.id) == "string" and node.id ~= ""
	end
	if (node.kind ~= "row" and node.kind ~= "col") or type(node.children) ~= "table" then
		return false
	end
	for _, child in node.children do
		if not well_formed(child) then
			return false
		end
	end
	return true
end

local function keep(list: { Closed })
	while #list > M.MAX do
		table.remove(list, 1)
	end
	history:set(list)
end

function M.remember(closed: { Closed })
	local list = table.clone(history:peek())
	for i = #closed, 1, -1 do
		table.insert(list, closed[i])
	end
	keep(list)
end

function M.remember_chat(id: string)
	M.remember({ { tree = splits.tree.leaf(id), at = #splits.tabs:peek() + 1, focus = id } })
end

local function reopenable(entry: any): any
	if type(entry) ~= "table" or not well_formed(entry.tree) then
		return nil
	end
	local there: { [string]: boolean } = {}
	for _, c in sessions.now:peek().chats do
		there[c.id] = true
	end
	for _, key in splits.tabs:peek() do
		for _, id in splits.panes(key) do
			there[id] = nil
		end
	end
	local tree = entry.tree
	for _, id in splits.tree.leaves(tree) do
		if tree and (not there[id] or detached.has(id)) then
			tree = splits.tree.without(tree, id)
		end
	end
	return splits.tree.normalize(tree)
end

function M.reopen(): boolean
	if sessions.now:peek().state ~= "ready" then
		return false
	end
	local list = table.clone(history:peek())
	while #list > 0 do
		local entry: any = table.remove(list)
		local tree = reopenable(entry)
		if tree then
			local ids = splits.tree.leaves(tree)
			local focus = if table.find(ids, entry.focus) then entry.focus else ids[1]
			ui.batch(function()
				history:set(list)
				splits.restore(tree, if type(entry.at) == "number" then entry.at else math.huge)
				route.open_session(focus)
			end)
			return true
		end
	end
	if #history:peek() > 0 then
		history:set({})
	end
	return false
end

function M.any(): boolean
	return #history:get() > 0
end

splits.on_closed = M.remember

local KEY = keys.get("shell.reopen_tab") :: keys.Key
ui.command {
	id = KEY.id,
	title = keys.title(KEY),
	menu = KEY.menu,
	key = keys.key(KEY.id),
	reserved = KEY.reserved,
	run = function()
		M.reopen()
	end,
}

return M
