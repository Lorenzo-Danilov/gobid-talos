--!strict

local Icon = require("@ds/icon")
local Text = require("@ds/text")
local SearchField = require("@ds/search_field")
local faces = require("./faces")
local look = require("./look")

local MOST = 8

export type Found = { id: string, kind: string, title: string, about: string, factory: string? }

return function(zeron: any): any
	return ui.component(function(props: { all: () -> { Found }, on_open: (it: Found) -> () }): Node
		local text = ui.use_state("")
		local found = ui.computed(function(): { Found }
			local wanted = string.lower(text:get())
			local out = {}
			if string.match(wanted, "%S") then
				for _, it in props.all() do
					if #out < MOST and string.find(string.lower(`{it.title} {it.about}`), wanted, 1, true) then
						table.insert(out, it)
					end
				end
			end
			return out
		end)

		return ui.div {
			relative = true,
			w = 320,
			min_w = 0,
			z = 5,
			SearchField { value = text, name = zeron.s("find.hint"), placeholder = zeron.s("find.hint"), size = "sm", w = "100%" },
			ui.show(function(): boolean
				return string.match(text:get(), "%S") ~= nil
			end, function(): Node
				return ui.column {
					absolute = true,
					left = 0,
					right = 0,
					top = 32,
					p = 5,
					rounded = 12,
					border = 1,
					border_color = "$border.strong",
					bg = "$zeron.menu.solid",
					shadow = "$shadow.lg",
					ui.show(function(): boolean
						return #found:get() == 0
					end, function(): Node
						return Text { zeron.t("find.none"), style = "caption", tone = "tertiary", p = "$space.2" }
					end),
					ui.each(found, function(it: Found): Node
						return ui.button(look.plain {
							id = `factory-found-{it.kind}-{it.id}`,
							label = it.title,
							w_full = true,
							px = "$space.2",
							py = 6,
							gap = "$space.3",
							items = "center",
							justify = "start",
							rounded = 8,
							hover = { bg = "$hover" },
							on_click = function()
								text:set("")
								props.on_open(it)
							end,
							if it.kind == "agent"
								then faces.Face { id = it.id, size = 24 }
								else ui.overlay { w = 24, h = 24, shrink = 0, rounded = 6, bg = "$hover", items = "center", justify = "center", color = "$text.secondary", Icon { name = if it.kind == "factory" then "widget" else "checklist", size = 13 } },
							ui.column { grow = 1, min_w = 0, items = "start", Text { it.title, style = "body", truncate = true, w_full = true }, Text { it.about, style = "caption", tone = "tertiary", truncate = true, w_full = true } },
						})
					end, {
						key = function(it: Found): string
							return `{it.kind}/{it.id}/{it.about}`
						end,
						w_full = true,
					} :: any),
				}
			end),
		}
	end)
end
