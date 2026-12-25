local ds = require("@ds")
local locale = require("@ds/locale")
local TalosLive = require("@app/screens/chat/talos_live")
local TalosPanel = require("@app/screens/chat/talos_panel")
local TalosPick = require("@app/screens/chat/talos_pick")
local TalosSide = require("@app/screens/chat/talos_side")

local M = {}

M.WIDTH, M.RAIL = 288, 36

local chosen = ui.persist("talos_dock_open", nil :: boolean?)

local function with_chat(f: (id: string) -> ()): () -> ()
	return function()
		local id = TalosLive.current_id()
		if id then
			f(id)
		end
	end
end

local function terminal_asks(): boolean
	local side = TalosLive.current_side()
	return side ~= nil and (side.panel_open or side.waiting) and not TalosPanel.is_shown()
end

local open_panel = with_chat(TalosPanel.open)

function M.Dock(props: { roomy: () -> boolean }): Node
	local function open(): boolean
		local pick = chosen:get()
		if pick == nil then
			return props.roomy()
		end
		return pick
	end
	return ui.show(function(): boolean
		return TalosLive.current_side() ~= nil
	end, ui.column {
		id = "talos-dock",
		shrink = 0,
		h_full = true,
		pointer_events = "auto",
		w = function(): any
			return ui.raw(if open() then M.WIDTH else M.RAIL, "the terminal's side column, or its rail")
		end,
		ui.row {
			w_full = true,
			shrink = 0,
			items = "center",
			justify = "end",
			gap = "$space.1",
			p = "$space.1",
			ui.show(open, ds.IconButton {
				id = "talos-dock-new",
				icon = "chat-add",
				label = ui.t("chat.talos_panel.new_chat") :: any,
				size = "sm",
				on_click = with_chat(function(id: string)
					local instance = TalosLive.parse(id)
					if instance then
						TalosLive.new_chat(instance)
					end
				end),
			}),
			ds.IconButton {
				id = "talos-dock-toggle",
				icon = function(): any
					return if open() then "alt-arrow-right" else "alt-arrow-left"
				end,
				label = ui.t("chat.talos_panel.toggle") :: any,
				size = "sm",
				on_click = function()
					chosen:set(not open())
				end,
			},
		},
		ui.show(function(): boolean
			return terminal_asks() and not open()
		end, ds.IconButton { id = "talos-dock-panel-rail", icon = "terminal", label = ui.t("chat.talos_panel.open") :: any, size = "sm", on_click = open_panel }),
		ui.show(function(): boolean
			return terminal_asks() and open()
		end, ui.column {
			id = "talos-dock-asks",
			w_full = true,
			shrink = 0,
			gap = "$space.2",
			p = "$space.3",
			ui.text {
				function(): string
					local side = TalosLive.current_side()
					return locale.s(if side and side.waiting then "chat.talos_panel.waiting" else "chat.talos_panel.notice_panel")
				end,
				text_size = "$font.size.sm",
				color = "$text.secondary",
			},
			ds.Button { ui.t("chat.talos_panel.open") :: any, id = "talos-dock-panel", tone = "secondary", size = "sm", on_click = open_panel },
		}),
		ui.show(open, ui.column {
			w_full = true,
			grow = 1,
			min_h = 0,
			TalosSide.Side {
				side = TalosLive.current_side,
				on_compaction = with_chat(function(id: string)
					TalosLive.run(id, "/context settings")
				end),
				on_mcp = with_chat(function(id: string)
					TalosLive.run(id, "/mcp")
				end),
				on_model = with_chat(function(id: string)
					TalosPick.open("model", id)
				end),
				on_limit = function(kind: any, value: number?)
					local id = TalosLive.current_id()
					if id then
						TalosLive.set_limit(id, kind, value)
					end
				end,
			},
		}),
	})
end

return M
