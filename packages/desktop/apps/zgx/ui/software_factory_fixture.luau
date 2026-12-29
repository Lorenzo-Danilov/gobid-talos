local ds = require("@ds")
ds.setup()

local light = ui.state("factory_fixture.light", false)
ui.theme.follow_system(false)
ui.theme.current:set("zeron-dark")

return ui.column {
	id = "root",
	w_full = true,
	h_full = true,
	bg = "$zeron.window",
	ui.button {
		id = "fixture-light",
		label = "Light",
		absolute = true,
		right = 0,
		bottom = 0,
		w = 6,
		h = 6,
		z = 1,
		bg = "#00000000",
		on_click = function()
			light:set(not light:peek())
			ui.theme.current:set(if light:peek() then "zeron-light" else "zeron-dark")
		end,
	},
	ui.column {
		w_full = true,
		h_full = true,
		provide = { page = { id = "factory", title = "Software Factory" }, panel = { page = { plugin = "software-factory", id = "factory" } } },
		ui.column { id = "slot", class = "plugin-page plugin-software-factory", w_full = true, h_full = true, ui.text { "placeholder" } },
	},
}
