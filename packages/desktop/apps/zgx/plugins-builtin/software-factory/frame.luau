--!strict

local Icon = require("@ds/icon")
local Text = require("@ds/text")
local faces = require("./faces")
local icons = require("./icons")
local look = require("./look")
local Tally = require("./tally")

return function(zeron: any): any
	local M = {}

	local function tab(id: string, icon: Node, label: string, on: () -> boolean, lit: (() -> boolean)?, on_click: () -> ()): Node
		return ui.button(look.plain {
			id = id,
			label = label,
			tooltip = label,
			relative = true,
			w = 34,
			h = 34,
			rounded = 9,
			items = "center",
			justify = "center",
			bg = function(): string
				return if on() then "$pressed" else "#00000000"
			end,
			hover = { bg = "$hover" },
			color = function(): string
				return if on() then "$text.primary" else "$text.secondary"
			end,
			on_click = on_click,
			icon,
			ui.show(function(): boolean
				return lit ~= nil and lit()
			end, function(): Node
				return ui.div { absolute = true, right = 5, top = 5, w = 7, h = 7, rounded = "$radius.full", bg = "$warning" }
			end),
		})
	end

	local BRAIN: { [string]: boolean } = { brain = true, chart = true, factory = true }

	function M.Rail(props: { ready: () -> boolean, place: State<string>, waiting: () -> number, unseen: () -> number, person: string, on_go: (where: string) -> () }): Node
		local function at(where: string): () -> boolean
			return function(): boolean
				local now = props.place:get()
				return now == where or (where == "brain" and BRAIN[now] == true)
			end
		end
		local function place(where: string, icon: Node, lit: (() -> boolean)?): Node
			return tab(`factory-go-{where}`, icon, zeron.s(`place.{where}`), at(where), lit, function()
				props.on_go(where)
			end)
		end
		return ui.column {
			w = 48,
			h_full = true,
			shrink = 0,
			py = "$space.1",
			gap = 6,
			items = "center",
			ui.show(props.ready, function(): Node
				return ui.column {
					gap = 6,
					items = "center",
					place("agents", Icon { name = "bot", size = 17 }, function(): boolean
						return props.unseen() > 0
					end),
					place("home", Icon { name = "widget", size = 17 }, function(): boolean
						return props.waiting() > 0
					end),
					place("brain", icons { name = "brain" }),
					place("artifacts", icons { name = "shapes" }),
					place("market", icons { name = "shop" }),
				}
			end),
			ui.div { grow = 1 },
			place("report", icons { name = "bug" }),
			ui.show(props.ready, function(): Node
				return place("settings", Icon { name = "settings", size = 17 })
			end),
			ui.div { pt = 4, faces.Person { name = props.person, size = 28, filled = true } },
		}
	end

	function M.Foot(props: { ready: () -> boolean, busy: () -> number, waiting: () -> number }): Node
		return ui.row {
			w_full = true,
			h = 28,
			shrink = 0,
			px = "$space.4",
			gap = "$space.4",
			items = "center",
			justify = "end",
			ui.show(props.ready, function(): Node
				return ui.row {
					gap = "$space.4",
					items = "center",
					ui.row {
						gap = 6,
						items = "center",
						look.dot("$text.primary"),
						Text { function(): string
							return zeron.s("count.working", { n = props.busy() })
						end, style = "caption", tone = "secondary" },
					},
					Tally { count = props.waiting, text = function(n: number): string
						return zeron.s("count.needs", { n = n })
					end, tone = "$warning" },
				}
			end),
		}
	end

	return M
end
