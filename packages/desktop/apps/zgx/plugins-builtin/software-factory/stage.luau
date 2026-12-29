--!strict

local motion = require("@ds/motion")

local ZOOM_MS = 420
local FAR = 0.97
local ZOOMS: { [string]: boolean } = { chart = true, factory = true }

return function(place: State<string>, panel: any): any
	local zoom = ui.use_state(0)
	local from = { x = 0, y = 0, scale = 1 }
	local flight: any = nil

	local function fly(start: number, stop: number)
		if flight then
			flight:cancel()
			flight = nil
		end
		if motion.reduced_now() then
			zoom:set(stop)
			return
		end
		zoom:set(start)
		flight = anime.animate(zoom, { value = stop, duration = ZOOM_MS, ease = "inOut(3)" })
	end

	local self = {}

	function self.open(card: any)
		local room = panel.element
		from.x, from.y, from.scale = 0, 0, FAR
		if card and card.width and room and room.width and room.width > 0 then
			from.x = card.x + card.width / 2 - room.x - room.width / 2
			from.y = card.y + card.height / 2 - room.y - room.height / 2
			from.scale = card.width / room.width
		end
		fly(0, 1)
	end

	function self.close()
		fly(1, 0)
	end

	function self.reset()
		if flight then
			flight:cancel()
			flight = nil
		end
		zoom:set(0)
	end

	local function far(): number
		return 1 - zoom:get()
	end

	function self.show(where: string, node: Node): Node
		local room = where == "factory"
		return ui.div {
			w_full = true,
			h_full = true,
			z = if room then 2 else 1,
			rounded = 14,
			overflow = "hidden",
			bg = if room then "$background" else nil,
			opacity = function(): number
				local now = place:get()
				if not (ZOOMS[where] and ZOOMS[now]) then
					return if now == where then 1 else 0
				end
				return if room then math.min(1, zoom:get() * 4) else math.clamp(1 - zoom:get() * 2.5, 0, 1)
			end,
			scale = if room then function(): number
				return 1 - (1 - from.scale) * far()
			end else nil,
			x = if room then function(): number
				return from.x * far()
			end else nil,
			y = if room then function(): number
				return from.y * far()
			end else nil,
			node,
		}
	end

	self.enter = { opacity = { 0, 1 }, duration = 240 }
	self.exit = { opacity = 0, duration = ZOOM_MS, ease = "in(6)" }
	return self
end
