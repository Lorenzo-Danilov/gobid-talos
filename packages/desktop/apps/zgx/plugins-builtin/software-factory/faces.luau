--!strict

local motion = require("@ds/motion")
local characters = require("./characters")
local look = require("./look")

local M = {}

M.ink = characters.ink

export type Mood = "working" | "needs" | "idle" | "still"

function M.Body(props: { id: string, size: number, mood: string? }): Node
	return ui.svg {
		code = characters.svg(props.id),
		w = props.size,
		h = props.size,
		shrink = 0,
		aria_hidden = true,
		opacity = if props.mood == "idle" then 0.5 else 1,
		y = if props.mood == "working" and not motion.reduced_now() then ui.loop { from = 0, to = -props.size * 0.09, duration = 680, fps = 20 } else 0,
	}
end

function M.Face(props: { id: string, size: number?, mood: (() -> string)?, tooltip: string?, bare: boolean?, ring: boolean? }): Node
	local size = props.size or 24
	local function mood(): string
		return if props.mood then props.mood() else "still"
	end
	return ui.overlay {
		w = size,
		h = size,
		shrink = 0,
		items = "center",
		justify = "center",
		rounded = math.floor(size * 0.24),
		tooltip = props.tooltip,
		aria_hidden = true,
		border = if props.ring then 1 else nil,
		border_color = if props.ring then "$background" else nil,
		bg = function(): string
			if mood() == "needs" then
				return "$zeron.tone.warning.edge"
			end
			return if props.bare then "#00000000" elseif props.ring then "$zeron.menu.solid" else "$hover"
		end,
		ui.presence(mood, function(now: string): Node
			return M.Body { id = props.id, size = math.floor(size * if props.bare then 0.92 else 0.68), mood = now }
		end),
	}
end

function M.Stack(props: { roles: { any }, size: number }): Node
	local row: { [any]: any } = { shrink = 0, items = "center", pr = 4 }
	for i, role in props.roles do
		if i > 3 then
			break
		end
		table.insert(row, ui.div { mr = -5, z = 4 - i, M.Face { id = role.id, size = props.size, ring = true } })
	end
	return ui.row(row :: any)
end

function M.Person(props: { name: string, size: number?, filled: boolean? }): Node
	local size = props.size or 24
	return ui.overlay {
		w = size,
		h = size,
		shrink = 0,
		items = "center",
		justify = "center",
		rounded = "$radius.full",
		border = 1,
		border_color = if props.filled then "#00000000" else "$border.strong",
		bg = if props.filled then "#bda99c" else "$hover",
		color = if props.filled then "#1b1714" else "$text.primary",
		aria_hidden = true,
		ui.text { look.initials(props.name), text_size = math.floor(size * 0.34), weight = 600, literal = true },
	}
end

return M
