--!strict

export type Rules = { hold: boolean, most: string, tell: boolean }

local FIRST: Rules = { hold = false, most = "0", tell = true }

return function(zeron: any): any
	local M = {}
	local kept = zeron.store("rules", nil)
	local mine = ui.state("factory.rules", nil :: Rules?)

	local function whole(found: any): Rules
		local out = table.clone(FIRST)
		for key, value in if type(found) == "table" then found else {} do
			(out :: any)[key] = value
		end
		return out
	end

	function M.get(): Rules
		return mine:get() or whole(kept:get())
	end

	function M.set(key: string, value: any)
		local now = table.clone(mine:peek() or whole(kept:peek()))
		;(now :: any)[key] = value
		mine:set(now)
		kept:set(now)
	end

	function M.most(): number?
		local now = M.get()
		if now.hold then
			return 0
		end
		local most = tonumber(now.most) or 0
		return if most > 0 then most else nil
	end

	return M
end
