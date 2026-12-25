local ds = require("@ds")
local locale = require("@ds/locale")
local look = require("@ds/look")
local Grid = require("@app/screens/chat/talos_grid")
local TalosLive = require("@app/screens/chat/talos_live")

local M = {}

local REFRESH_MS = 500
local ESCAPES = 5
local MARGIN, HEAD = 48, 44

local shown = ui.state("talos_panel_shown", false)
local chat = ui.state("talos_panel_chat", nil :: string?)
local frame = ui.state("talos_panel_frame", nil :: Grid.Frame?)
local failed = ui.state("talos_panel_failed", nil :: string?)
local seen_open = false
local pressing = false
local waiting_keys: { string } = {}
local polling = false

local function forget()
	seen_open = false
	pressing = false
	waiting_keys = {}
	ui.batch(function()
		shown:set(false)
		chat:set(nil)
		frame:set(nil)
		failed:set(nil)
	end)
	TalosLive.refresh()
end

local function fetch()
	local id = chat:peek()
	if not id then
		return
	end
	TalosLive.call(id, "panel"):after(function(f: any)
		if chat:peek() ~= id or type(f) ~= "table" or type(f.lines) ~= "table" then
			return
		end
		if f.panel_open or f.waiting then
			seen_open = true
		elseif seen_open then
			forget()
			return
		end
		ui.batch(function()
			frame:set(f)
			failed:set(nil)
		end)
	end, function(err: any)
		if chat:peek() == id then
			failed:set(tostring(err))
		end
	end)
end

local function flush()
	local id = chat:peek()
	if pressing or not id or #waiting_keys == 0 then
		return
	end
	pressing = true
	local keys = waiting_keys
	waiting_keys = {}
	local function done()
		pressing = false
		fetch()
		flush()
	end
	TalosLive.call(id, "keys", { keys = keys }):after(done, done)
end

function M.press(...: string)
	for _, key in { ... } do
		table.insert(waiting_keys, key)
	end
	flush()
end

function M.open(id: string)
	seen_open = false
	waiting_keys = {}
	ui.batch(function()
		chat:set(id)
		frame:set(nil)
		failed:set(nil)
		shown:set(true)
	end)
	fetch()
	if polling then
		return
	end
	polling = true
	ui.every(REFRESH_MS, function(): boolean
		if not shown:peek() then
			polling = false
			return false
		end
		if not pressing then
			fetch()
		end
		return true
	end)
end

function M.leave()
	local id = chat:peek()
	forget()
	if not id then
		return
	end
	local left = ESCAPES
	local function escape()
		if left == 0 then
			return
		end
		left -= 1
		TalosLive.call(id, "keys", { keys = { "escape" } }):after(function(r: any)
			if type(r) == "table" and r.panelOpen then
				escape()
			else
				TalosLive.refresh()
			end
		end, function() end)
	end
	escape()
end

function M.is_shown(): boolean
	return shown:get()
end

local function room(): (number, number)
	local size: any = (ui :: any).window.size:get()
	return math.max(320, size.width - MARGIN * 2), math.max(200, size.height - MARGIN * 2 - HEAD)
end

local function cell(): Grid.Cell
	local w, h = room()
	local f = frame:get()
	return if f then Grid.cell(f, w, h) else { w = 1, h = 1, size = Grid.SIZE_MIN }
end

local function box(): (number, number)
	local f = frame:get()
	if not f then
		local w, h = room()
		return math.min(w, 720), math.min(h, 420)
	end
	local c = cell()
	return math.ceil(f.columns * c.w), math.ceil(#f.lines * c.h)
end

local WHY = "the terminal's own grid of cells"

local function screen(): Node
	return ui.div {
		id = "talos-panel-screen",
		role = "group",
		label = ui.t("chat.talos_panel.screen") :: any,
		focusable = true,
		overflow = "hidden",
		w = function(): any
			return ui.raw((box()), WHY)
		end,
		h = function(): any
			local _, h = box()
			return ui.raw(h, WHY)
		end,
		on_mount = function(el: Element)
			ui.after(0, function()
				el:focus()
			end)
		end,
		on_key = function(e: any): boolean?
			local key = Grid.key(e)
			if not key then
				return nil
			end
			M.press(key)
			return true
		end,
		on_release = function(e: any)
			local f = frame:peek()
			if f then
				local col, row = Grid.at(f, cell(), e.local_x, e.local_y)
				M.press(`click@{col},{row}`)
			end
		end,
		on_wheel = function(e: any): boolean?
			local f = frame:peek()
			if f and e.dy ~= 0 and not pressing then
				local col, row = Grid.at(f, cell(), e.local_x, e.local_y)
				M.press(`{if e.dy < 0 then "wheelup" else "wheeldown"}@{col},{row}`)
			end
			return true
		end,
		ui.canvas {
			w_full = true,
			h_full = true,
			label = ui.t("chat.talos_panel.screen") :: any,
			draw = function(c: any)
				local f = frame:get()
				if f then
					Grid.draw(c, f, cell(), look.code_family())
				end
			end,
		},
	}
end

local function head(): Node
	return ui.row {
		w_full = true,
		h = ui.raw(HEAD, "the panel's head"),
		shrink = 0,
		items = "center",
		gap = "$space.2",
		px = "$space.3",
		ds.Icon { name = "terminal", size = 16, color = "$text.secondary" },
		ds.Text { ui.t("chat.talos_panel.title") :: any, style = "label" },
		ui.text {
			function(): string
				local err = failed:get()
				local f = frame:get()
				if err then
					return locale.s("chat.talos_panel.failed", { error = err })
				elseif f and f.waiting then
					return locale.s("chat.talos_panel.waiting")
				end
				return locale.s("chat.talos_panel.hint")
			end,
			id = "talos-panel-hint",
			grow = 1,
			min_w = 0,
			truncate = true,
			text_size = "$font.size.sm",
			color = "$text.tertiary",
		},
		ds.IconButton { id = "talos-panel-close", icon = "close", label = ui.t("chat.talos_panel.close") :: any, size = "sm", on_click = M.leave },
	}
end

function M.Overlay(): Node
	return ui.modal {
		open = function(): boolean
			return shown:get()
		end,
		on_close = M.leave,
		label = ui.t("chat.talos_panel.title") :: any,
		w = function(): any
			return ui.raw((box()), WHY)
		end,
		p = 0,
		gap = 0,
		rounded = "$zeron.dialog.radius",
		bg = "$zeron.dialog.solid",
		shadow = "$zeron.dialog.shadow",
		dismiss_on_backdrop = false,
		build = function(): Node
			return ui.column { id = "talos-panel", w_full = true, overflow = "hidden", rounded = "$zeron.dialog.radius", head(), screen() }
		end,
	}
end

return M
