--!strict

local Button = require("@ds/button")
local Icon = require("@ds/icon")
local Text = require("@ds/text")
local look = require("./look")

local M = {}

function M.tile(icon: any, size: number?): Node
	local side = size or 28
	return ui.overlay {
		w = side,
		h = side,
		shrink = 0,
		rounded = math.floor(side * 0.26),
		items = "center",
		justify = "center",
		bg = "$hover",
		border = 1,
		border_color = "$border.subtle",
		color = "$text.secondary",
		if type(icon) == "string" then Icon { name = icon :: any, size = math.floor(side * 0.52) } else icon,
	}
end

function M.press(props: { label: string, on_click: () -> (), tone: string?, id: string?, icon: any?, disabled: any?, size: string? }): Node
	return Button {
		id = props.id,
		tone = (props.tone or "secondary") :: any,
		size = (props.size or "sm") :: any,
		disabled = props.disabled,
		on_click = props.on_click,
		if props.icon then Icon { name = props.icon, size = 13 } else nil,
		props.label,
	}
end

function M.group(title: string, trail: Node?): Node
	return ui.row {
		w_full = true,
		h = 26,
		px = "$space.2",
		items = "center",
		Text { title, style = "caption", tone = "tertiary", weight = 500, grow = 1, min_w = 0, truncate = true },
		trail,
	}
end

function M.item(props: { id: string?, label: string, lead: Node, on: () -> boolean, on_click: () -> (), count: (() -> number)?, hot: boolean?, second: (() -> string)?, trail: Node? }): Node
	return ui.button(look.plain {
		id = props.id,
		label = props.label,
		w_full = true,
		px = "$space.2",
		py = if props.second then 7 else 6,
		gap = "$space.3",
		items = "center",
		justify = "start",
		rounded = 9,
		bg = function(): string
			return if props.on() then "$pressed" else "#00000000"
		end,
		hover = { bg = "$hover" },
		on_click = props.on_click,
		props.lead,
		ui.column {
			grow = 1,
			min_w = 0,
			items = "start",
			ui.text { props.label, literal = true, text_size = "$font.size.md", line_height = 18, weight = if props.second then 600 else 500, truncate = true, w_full = true },
			if props.second then Text { props.second, style = "caption", tone = "secondary", truncate = true, w_full = true } else nil,
		},
		if props.count
			then ui.show(function(): boolean
				return (props.count :: any)() > 0
			end, function(): Node
				return ui.text { function(): string
					return tostring((props.count :: any)())
				end, literal = true, text_size = "$font.size.sm", weight = if props.hot then 600 else 400, shrink = 0, color = if props.hot then "$warning" else "$text.tertiary" }
			end)
			else nil,
		props.trail,
	})
end

function M.card(props: { [any]: any }): Node
	local out: { [any]: any } = { w_full = true, px = "$space.4", rounded = 14, border = 1, border_color = "$border", bg = "$surface.base" }
	for key, value in props do
		out[key] = value
	end
	return ui.column(out :: any)
end

function M.head(title: string, trail: Node?): Node
	return ui.row {
		w_full = true,
		h = 54,
		shrink = 0,
		px = "$space.4",
		gap = "$space.3",
		items = "center",
		ui.text { title, literal = true, text_size = 14, weight = 600, grow = 1, min_w = 0, truncate = true },
		trail,
	}
end

function M.trim(text: string): string
	return string.gsub(string.gsub(text, "%s+", " "), "^%s*(.-)%s*$", "%1")
end

return M
