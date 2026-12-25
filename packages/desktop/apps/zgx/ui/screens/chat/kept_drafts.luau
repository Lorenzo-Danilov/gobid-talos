local ComposerAtoms = require("@ds/composer_atoms")
local LaneTab = require("@app/screens/chat/lane_tab")
local Shared = require("@app/screens/chat/shared")
local detached = require("@app/screens/shell/detached")

local M = {}

M.MAX = 50

export type Draft = { text: string, atoms: { ComposerAtoms.AtomEntry }, quotes: { [string]: string } }
type Saved = { text: string, atoms: { any }, cargo: { any }, quotes: { [string]: string }, at: number }

local drafts = ui.shared("chat.composer.drafts", {} :: { [string]: any })
local chips = ui.shared("chat.composer.chips_made", 0)
local closing = ui.shared("app.closing", false)
local saved = ui.persist("chat_drafts", {} :: { [string]: Saved })
local restored = ui.state("chat_drafts_restored", false)

local function list_of(value: any): any
	return if type(value) == "table" then value else {}
end

local function in_page(id: string): Draft
	if Shared.showing() == id then
		return { text = Shared.text:peek(), atoms = ComposerAtoms.live(Shared.atoms), quotes = Shared.quotes:peek() }
	end
	local d = list_of(drafts:peek()[id])
	return { text = if type(d.text) == "string" then d.text else "", atoms = list_of(d.atoms), quotes = list_of(d.quotes) }
end

local function in_window(id: string): Draft
	local lane = LaneTab.draft_of(id)
	return { text = lane.text:peek(), atoms = ComposerAtoms.live(lane.atoms), quotes = lane.quotes:peek() }
end

local function put_in_page(id: string, d: Draft)
	if Shared.showing() == id then
		ComposerAtoms.apply(Shared.text, Shared.atoms, d.text, d.atoms)
		Shared.quotes:set(d.quotes)
		return
	end
	local all = table.clone(drafts:peek())
	local now = table.clone(all[id] or { cargo = {}, chosen = {} })
	now.text, now.atoms, now.quotes = d.text, d.atoms, d.quotes
	all[id] = now
	drafts:set(all)
end

local function put_in_window(id: string, d: Draft)
	local lane = LaneTab.draft_of(id)
	ComposerAtoms.apply(lane.text, lane.atoms, d.text, d.atoms)
	lane.quotes:set(d.quotes)
end

local EMPTY: Draft = { text = "", atoms = {}, quotes = {} }

local function joined(first: Draft, second: Draft): Draft
	if first.text == "" then
		return second
	elseif second.text == "" then
		return first
	end
	local before = first.text .. "\n\n"
	local atoms = table.clone(first.atoms)
	for _, atom in ComposerAtoms.shift(second.atoms, ComposerAtoms.char_len(before)) do
		table.insert(atoms, atom)
	end
	local quotes = table.clone(first.quotes)
	for line, passage in second.quotes do
		quotes[line] = passage
	end
	return { text = before .. second.text, atoms = atoms, quotes = quotes }
end

function M.to_window(id: string)
	local d = joined(in_page(id), in_window(id))
	put_in_window(id, d)
	put_in_page(id, EMPTY)
end

function M.to_page(id: string)
	local d = joined(in_page(id), in_window(id))
	put_in_page(id, d)
	put_in_window(id, EMPTY)
end

local function same(a: any, b: any): boolean
	if type(a) ~= "table" or type(b) ~= "table" then
		return a == b
	end
	for k, v in a do
		if not same(v, b[k]) then
			return false
		end
	end
	for k in b do
		if a[k] == nil then
			return false
		end
	end
	return true
end

local function current(): { [string]: Saved }
	local before = list_of(saved:peek())
	local ids: { [string]: boolean } = {}
	for id in drafts:peek() do
		ids[id] = true
	end
	ids[Shared.showing()] = true
	for _, item in detached.list:peek() do
		ids[item.id] = true
	end
	ids[""] = nil
	local out: { [string]: Saved } = {}
	local order: { string } = {}
	for id in ids do
		local d = if detached.has(id) then in_window(id) else in_page(id)
		local cargo = Shared.peek_cargo(id)
		if d.text ~= "" or #cargo > 0 then
			local was = before[id]
			local unmoved = type(was) == "table" and was.text == d.text and type(was.at) == "number"
			out[id] = { text = d.text, atoms = d.atoms, cargo = cargo, quotes = d.quotes, at = if unmoved then was.at else os.time() }
			table.insert(order, id)
		end
	end
	if #order > M.MAX then
		table.sort(order, function(a: string, b: string): boolean
			return out[a].at > out[b].at
		end)
		for i = M.MAX + 1, #order do
			out[order[i]] = nil
		end
	end
	return out
end

local function restore()
	local top = chips:peek()
	for id, was in list_of(saved:peek()) do
		if type(id) == "string" and id ~= "" and type(was) == "table" and type(was.text) == "string" then
			local d: Draft = { text = was.text, atoms = ComposerAtoms.restyle(list_of(was.atoms)), quotes = list_of(was.quotes) }
			if detached.has(id) then
				put_in_window(id, d)
			elseif in_page(id).text == "" then
				put_in_page(id, d)
			end
			local cargo = list_of(was.cargo)
			if #cargo > 0 and #Shared.peek_cargo(id) == 0 then
				Shared.set_cargo_of(id, cargo)
			end
			for _, item in cargo do
				local n = tonumber(string.match(tostring(list_of(item).id or ""), "(%d+)$"))
				if n and n > top then
					top = n
				end
			end
		end
	end
	if top ~= chips:peek() then
		chips:set(top)
	end
end

local EVERY = 250
local saved_at = -math.huge
local function save()
	saved_at = ui.now()
	local now = current()
	if not same(now, saved:peek()) then
		saved:set(now)
	end
end

function M.start()
	if not restored:peek() then
		restored:set(true)
		ui.batch(restore)
	end
	ui.effect(function()
		drafts:get()
		Shared.text:len()
		Shared.atoms:len()
		Shared.cargo:get()
		Shared.quotes:get()
		for _, item in detached.list:get() do
			local lane = LaneTab.draft_of(item.id)
			lane.text:len()
			lane.atoms:len()
			lane.quotes:get()
		end
		local wait = EVERY - (ui.now() - saved_at)
		if wait <= 0 then
			save()
		else
			ui.after(wait, save)
		end
	end)
	ui.effect(function()
		if closing:get() == true then
			save()
		end
	end)
end

return M
