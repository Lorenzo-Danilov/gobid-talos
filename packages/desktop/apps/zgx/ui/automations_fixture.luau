ui.theme.strict("warn")
local ds = require("@ds")
ds.setup()

local data = require("@screens/settings/automations_data")
local page = require("@screens/settings/automations")

local terminals = ui.state("test_automations_terminals", {} :: { any })
local replies = ui.state("test_automations_replies", {} :: { [string]: any })
local sent = ui.state("test_automations_sent", "")

local answers: { [string]: (arg: any) -> any } = {
	["talos_live.list"] = function(_arg: any): any
		return terminals:peek()
	end,
	["talos_live.schedules"] = function(arg: any): any
		return replies:peek()[`{arg.instance}:{arg.tab}`] or { unsupported = true }
	end,
	["talos_live.schedule_request"] = function(arg: any): any
		sent:set(ui.json.encode(arg))
		return { tab = arg.tab, request = { id = "r1", action = arg.action, state = "waiting" } }
	end,
}

data.call = function(name: string, arg: any): any
	return {
		after = function(_self: any, ok: (value: any) -> (), _failed: any)
			ok(answers[name](arg))
		end,
	}
end

return ui.scroll {
	w_full = true,
	h_full = true,
	ui.column { w_full = true, p = "$space.6", items = "center", page.view() },
}
