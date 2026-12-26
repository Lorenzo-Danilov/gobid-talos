local M = {}

export type Item = { id: string, slot: number }

M.list = ui.persist("chat_windows", {} :: { Item })
M.active = ui.shared("chat_windows.active", "")
local again = ui.persist("chat_windows_again", {} :: { Item })

M.served = false

local grabs: { [string]: { number } } = {}

local function tell(name: string, arg: any?)
	pcall(ui.invoke, name, arg)
end

do
	local kept: { Item } = {}
	local ids: { [string]: boolean } = {}
	local slots: { [number]: boolean } = {}
	local saved: any = M.list:peek()
	local returning: any = again:peek()
	for _, items in { saved, returning } do
		for _, item in if type(items) == "table" then items else {} do
			local id: any = if type(item) == "table" then item.id else nil
			local slot: any = if type(item) == "table" then item.slot else nil
			if type(id) == "string" and id ~= "" and type(slot) == "number" and not ids[id] and not slots[slot] then
				ids[id], slots[slot] = true, true
				table.insert(kept, { id = id, slot = slot })
			end
		end
	end
	if type(saved) ~= "table" or #kept ~= #saved then
		M.list:set(kept)
	end
	if type(returning) ~= "table" or #returning > 0 then
		again:set({})
	end
end

function M.reopen_next_launch(items: { Item })
	again:set(items)
end

function M.waits_for_its_window(id: string): boolean
	if M.served then
		return false
	end
	for _, item in M.list:peek() do
		if item.id == id then
			return true
		end
	end
	return false
end

function M.has(id: string?): boolean
	if not M.served then
		return false
	end
	for _, item in M.list:peek() do
		if item.id == id then
			return true
		end
	end
	return false
end

function M.add(id: string, grab: { number }?)
	if M.has(id) then
		return
	end
	local taken: { [number]: boolean } = {}
	for _, item in M.list:peek() do
		taken[item.slot] = true
	end
	local slot = 1
	while taken[slot] do
		slot += 1
	end
	grabs[id] = grab
	M.list:push({ id = id, slot = slot })
end

function M.remove(id: string)
	local list: { Item } = {}
	for _, item in M.list:peek() do
		if item.id ~= id then
			table.insert(list, item)
		end
	end
	if #list ~= #M.list:peek() then
		M.list:set(list)
	end
end

function M.take_grab(id: string): { number }?
	local grab = grabs[id]
	grabs[id] = nil
	return grab
end

function M.raise(id: string)
	tell("chat_window.raise", id)
end

function M.raise_main()
	tell("chat_window.raise_main")
end

function M.title(id: string, title: string)
	tell("chat_window.title", { id = id, title = title })
end

return M
