--!strict

local Button = require("@ds/button")
local Icon = require("@ds/icon")
local Surface = require("@ds/surface")
local Text = require("@ds/text")
local TextField = require("@ds/text_field")
local faces = require("./faces")
local look = require("./look")
local Tally = require("./tally")

local SOLID = "$zeron.menu.solid"

return function(zeron: any): any
	return ui.component(function(props: {
		made: any,
		person: any?,
		roles: { any },
		roomy: boolean,
		cramped: () -> boolean,
		working: () -> number,
		needs: () -> number,
		ticker: () -> Node,
		on_save: (name: string, title: string) -> (),
	}): Node
		local writing = ui.use_state(false)
		local name = ui.use_state(if props.person then props.person.name else "")
		local title = ui.use_state(if props.person then props.person.title else "")
		local tall = if props.roomy then 128 else nil

		local function save()
			writing:set(false)
			props.on_save(name:peek(), title:peek())
		end

		local function on_key(e: any): boolean?
			if e.key == "enter" then
				save()
				return true
			elseif e.key == "escape" then
				writing:set(false)
				return true
			end
			return nil
		end

		local function form(): Node
			return Surface {
				kind = "raised",
				bg = SOLID,
				w_full = true,
				p = "$space.3",
				gap = "$space.2",
				rounded = 14,
				TextField { value = name, name = zeron.s("lead.name"), placeholder = zeron.s("lead.name"), autofocus = true, w_full = true, on_key = on_key },
				TextField { value = title, name = zeron.s("lead.title"), placeholder = zeron.s("lead.title"), w_full = true, on_key = on_key },
				ui.row {
					w_full = true,
					gap = "$space.2",
					justify = "end",
					Button { zeron.t("new.cancel"), size = "xs", tone = "ghost", on_click = function()
						writing:set(false)
					end },
					Button { zeron.t("lead.save"), size = "xs", tone = "primary", on_click = save },
				},
			}
		end

		local function nobody(): Node
			return ui.button(look.plain {
				id = `factory-lead-{props.made.id}`,
				label = `{props.made.title}: {zeron.s("lead.add")}`,
				w_full = true,
				h = tall or 44,
				rounded = 14,
				border = 1,
				border_dash = { 4, 4 },
				border_color = "$border.strong",
				items = "center",
				justify = "center",
				gap = "$space.2",
				color = "$text.tertiary",
				hover = { bg = "$hover" },
				on_click = function()
					writing:set(true)
				end,
				Icon { name = "plus", size = 13 },
				ui.text { zeron.s("lead.add"), text_size = "$font.size.sm" },
			})
		end

		local function card(who: any): Node
			return Surface {
				id = `factory-lead-{props.made.id}`,
				kind = "raised",
				bg = look.paper("person"),
				label = `{who.name}, {who.title}`,
				on_click = function()
					writing:set(true)
				end,
				w_full = true,
				h = tall,
				px = "$space.3",
				py = 10,
				gap = "$space.2",
				rounded = 14,
				border_color = "$border",
				hover = { bg = SOLID, border_color = "$border.strong" },
				ui.row {
					w_full = true,
					gap = "$space.3",
					items = "center",
					faces.Person { name = who.name, size = 34 },
					ui.column {
						grow = 1,
						min_w = 0,
						Text { who.name, style = "body", weight = 600, truncate = true },
						Text { who.title, style = "caption", tone = "secondary", truncate = true },
					},
				},
				ui.row {
					w_full = true,
					gap = "$space.2",
					items = "center",
					faces.Stack { roles = props.roles, size = 22 },
					Text { function(): string
						return if props.cramped() then tostring(#props.roles) else zeron.s("chart.agents", { n = #props.roles })
					end, style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
					Tally { count = props.working, text = tostring, tone = "$success" },
					Tally { count = props.needs, text = tostring, tone = "$warning" },
				},
				look.rule(),
				props.ticker(),
			}
		end

		return ui.presence(function(): string
			return if writing:get() then "form" elseif props.person then "card" else "nobody"
		end, function(now: string): Node
			if now == "form" then
				return form()
			end
			return if props.person then card(props.person) else nobody()
		end, { w_full = true, mode = "wait", enter = { opacity = { 0, 1 }, duration = 140 }, exit = { opacity = 0, duration = 60 } })
	end)
end
