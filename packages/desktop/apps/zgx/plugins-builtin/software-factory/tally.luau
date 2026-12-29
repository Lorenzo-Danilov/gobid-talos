--!strict

local RollText = require("@ds/roll_text")
local look = require("./look")

local FLASH_MS = 1100

return ui.component(function(props: { count: () -> number, text: (n: number) -> string, tone: string, always: boolean?, size: string? }): Node
	local lit = ui.use_state(false)
	local was: number? = nil
	local turn = 0
	local count = ui.computed(props.count)
	ui.effect(function()
		local n = count:get()
		if was ~= nil and was ~= n then
			turn += 1
			local mine = turn
			ui.after(0, function()
				lit:set(true)
			end)
			ui.after(FLASH_MS, function()
				if mine == turn then
					lit:set(false)
				end
			end)
		end
		was = n
	end)
	local function tone(): string
		return if props.count() > 0 then props.tone else "$text.tertiary"
	end
	return ui.show(function(): boolean
		return props.always == true or props.count() > 0
	end, function(): Node
		return ui.row {
			gap = 6,
			h = 22,
			px = 6,
			mx = -6,
			shrink = 0,
			items = "center",
			rounded = "$radius.md",
			color = tone,
			bg = function(): string
				if not lit:get() then
					return "#00000000"
				end
				return if props.tone == "$success" then "$zeron.tone.success.edge" else "$zeron.tone.warning.wash"
			end,
			look.dot(tone),
			RollText { function(): string
				return props.text(props.count())
			end, text_size = props.size or "$font.size.sm", weight = 500 },
		}
	end)
end)
