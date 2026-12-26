ui.theme.strict("warn")
local ds = require("@ds")
ds.setup()

local talos_side = require("@screens/chat/talos_side")

local data = ui.state("test_talos_side", false :: any)
local heard = ui.state("test_talos_side_heard", "")

local function hear(name: string): () -> ()
	return function()
		heard:set(heard:peek() .. name .. ";")
	end
end

return ui.row {
	w_full = true,
	h_full = true,
	talos_side.Side {
		side = function(): any
			local now = data:get()
			return if type(now) == "table" then now else nil
		end,
		on_compaction = hear("compaction"),
		on_mcp = hear("mcp"),
		on_model = hear("model"),
		on_limit = function(kind: string, value: number?)
			heard:set(`{heard:peek()}{kind}={if value then value else "none"};`)
		end,
	},
}
