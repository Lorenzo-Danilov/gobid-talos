local LaneTab = require("@app/screens/chat/lane_tab")
local lanes = require("@app/screens/chat/lanes")
local drafts = require("@app/screens/chat/kept_drafts")
local boundary = require("@app/screens/shell/boundary")
local closed_tabs = require("@app/screens/shell/closed_tabs")
local detached = require("@app/screens/shell/detached")
local route = require("@app/screens/shell/route")
local splits = require("@app/screens/shell/split")
local sessions = require("@account/sessions")
local ds = require("@ds")

local M = {}

local WIDTH, HEIGHT, LEAST_W, LEAST_H = 760, 760, 420, 360
local GONE_AFTER = 10000
local CLOSED_TOGETHER = 1000

local closing = ui.shared("app.closing", false)
local just_closed: { detached.Item } = {}

local function slot_of(id: string): string
	return `window-{id}`
end

local function tab_of(id: string): any
	return { id = slot_of(id), kind = "side_chat", chat = id, title = "", data = {} }
end

local function chat_of(id: string): any
	local now = sessions.now:get()
	for _, list in { now.chats, now.archived or {} } do
		for _, c in list do
			if c.id == id then
				return c
			end
		end
	end
	return nil
end

local function title_of(id: string): string
	local c = chat_of(id)
	return if c and type(c.title) == "string" and c.title ~= "" then c.title else ui.t("shell.windows.chat"):get()
end

local function let_go(id: string)
	if not detached.has(id) then
		return
	end
	detached.remove(id)
	drafts.to_page(id)
	lanes.watch(slot_of(id), nil)
end

local function next_after(id: string): string?
	local there: { [string]: boolean } = {}
	for _, c in sessions.now:peek().chats do
		there[c.id] = true
	end
	local key = splits.current_key()
	local tabs = table.clone(splits.tabs:peek())
	if key then
		table.insert(tabs, 1, key)
	end
	for _, tab in tabs do
		for _, pane in splits.panes(tab) do
			if pane ~= id and there[pane] then
				return pane
			end
		end
	end
	return nil
end

function M.open(id: string, grab: { number }?)
	if detached.has(id) then
		detached.raise(id)
		return
	end
	local after = if splits.focused:peek() == id then next_after(id) else nil
	local showing = splits.focused:peek() == id
	ui.batch(function()
		drafts.to_window(id)
		splits.take_out(id)
		detached.add(id, grab)
		if after then
			route.open_session(after)
		elseif showing then
			route.new_chat()
		end
	end)
end

function M.close(id: string)
	if not detached.has(id) then
		return
	end
	ui.batch(function()
		let_go(id)
		closed_tabs.remember_chat(id)
	end)
end

local function closed_by_the_system_or_hand(item: detached.Item)
	if closing:peek() == true then
		return
	end
	M.close(item.id)
	table.insert(just_closed, item)
	ui.after(CLOSED_TOGETHER, function()
		local at = table.find(just_closed, item)
		if at then
			table.remove(just_closed, at)
		end
	end)
end

ui.effect(function()
	if closing:get() == true and #just_closed > 0 then
		detached.reopen_next_launch(just_closed)
	end
end)

function M.dock(id: string)
	ui.batch(function()
		let_go(id)
		route.open_session(id)
	end)
	detached.raise_main()
end

local IN_WINDOW: { [string]: (id: string) -> () } = {
	["shell.close"] = M.close,
	["shell.find"] = function(id: string)
		LaneTab.open_find(tab_of(id))
	end,
	["shell.model_picker"] = function(id: string)
		LaneTab.open_model(tab_of(id))
	end,
	["shell.focus_composer"] = function(id: string)
		LaneTab.focus_composer(tab_of(id))
	end,
	["shell.archive"] = function(id: string)
		local c = chat_of(id)
		if c and c.status ~= "working" then
			let_go(id)
			sessions.archive(id)
		end
	end,
	["shell.pin"] = function(id: string)
		local sidebar: any = boundary.load("@app/screens/shell/sidebar")
		if sidebar then
			sidebar.pin(id)
		end
	end,
}
local QUIET: { [string]: boolean } = { ["shell.reload_interface"] = true, ["shell.reload"] = true }

local asked = ui.shared("chat_windows.asked", nil :: any)
local answered = ui.state("chat_windows_answered", 0)
ui.effect(function()
	local a = asked:get()
	if type(a) ~= "table" or a.seq == answered:peek() then
		return
	end
	answered:set(a.seq)
	local own = IN_WINDOW[a.command]
	if own then
		own(a.chat)
		return
	end
	if not QUIET[a.command] then
		detached.raise_main()
	end
	pcall(ui.invoke, "app.run_menu_command", a.command)
end)

ui.effect(function()
	local showing = splits.focused:get()
	local taken: { [string]: boolean } = if showing then { [showing] = true } else {}
	for _, key in splits.tabs:get() do
		for _, id in splits.panes(key) do
			taken[id] = true
		end
	end
	for _, item in detached.list:get() do
		if taken[item.id] then
			ui.batch(function()
				let_go(item.id)
			end)
		end
	end
end)

local function gone(): { string }
	local out: { string } = {}
	if sessions.now:get().state ~= "ready" then
		return out
	end
	for _, item in detached.list:get() do
		if not chat_of(item.id) then
			table.insert(out, item.id)
		end
	end
	return out
end
ui.effect(function()
	if #gone() > 0 then
		ui.after(GONE_AFTER, function()
			for _, id in gone() do
				let_go(id)
			end
		end)
	end
end)

local Window = ui.component(function(props: { chat: string, win: any }): Node
	local id, win = props.chat, props.win
	ui.effect(function()
		detached.title(id, title_of(id))
	end)
	ui.effect(function()
		if win.active:get() then
			detached.active:set(id)
		elseif detached.active:peek() == id then
			detached.active:set("")
		end
	end)
	ui.effect(function()
		local c = chat_of(id)
		if win.active:get() and c and (c.status == "done" or c.status == "failed") then
			sessions.seen(id)
		end
	end)
	ui.on_cleanup(function()
		if detached.active:peek() == id then
			detached.active:set("")
		end
	end)
	return ui.column {
		id = `chat-window-{id}`,
		w_full = true,
		h_full = true,
		bg = "$background",
		theme = function()
			return ds.look.window_theme()
		end,
		provide = {
			appearance = ui.computed(function(): string
				local kind = ui.theme.kind()
				return if kind == "light" or kind == "high-contrast-light" then "light" else "dark"
			end),
			route = { name = "session", session = id } :: any,
		},
		ui.row {
			w_full = true,
			h = 40,
			shrink = 0,
			px = "$space.3",
			gap = "$zeron.space.tight",
			items = "center",
			ds.FadeText {
				function(): string
					return title_of(id)
				end,
				id = `chat-window-title-{id}`,
				grow = 1,
				min_w = 0,
				text_size = "$font.size.sm",
				weight = "$font.weight.medium",
			},
			ds.IconButton {
				id = `chat-window-back-{id}`,
				label = ui.t("shell.windows.back"),
				tooltip_side = "bottom",
				size = "sm",
				tone = "quiet",
				on_click = function()
					M.dock(id)
				end,
				ds.Icon { name = "arrow-left", size = 14 },
			},
		},
		LaneTab.Tab { tab = tab_of(id) },
	}
end)

detached.served = true
drafts.start()

ui.windows(detached.list, function(item: detached.Item, win: any): any
	return {
		title = title_of(item.id),
		width = WIDTH,
		height = HEIGHT,
		min_width = LEAST_W,
		min_height = LEAST_H,
		frame_autosave = `zeron-zgx-chat-{item.slot}`,
		under_pointer = detached.take_grab(item.id),
		Window { chat = item.id, win = win },
	}
end, {
	key = function(item: detached.Item): string
		return item.id
	end,
	on_close = closed_by_the_system_or_hand,
})

return M
