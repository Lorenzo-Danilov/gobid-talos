local Grid = require("../screens/chat/talos_grid")
local Rows = require("../screens/chat/talos_rows")

local FRAME: any = {
	columns = 10,
	background = "#000000",
	foreground = "#ffffff",
	lines = { { { t = "ab" } }, { { t = "cd" } } },
}

test("Talos panel: a row's parts keep their columns past blocks and wide letters", function()
	local parts, columns = Grid.parts({ { t = "ab " }, { t = "██x", fg = "#ff0000" }, { t = "你a" } })
	expect(columns).to_be(9)
	expect(#parts).to_be(5)
	expect(parts[1].text).to_be("ab ")
	expect(parts[2].block).to_be(true)
	expect(parts[2].n).to_be(2)
	expect(parts[2].col).to_be(3)
	expect(parts[3].text).to_be("x")
	expect(parts[3].col).to_be(5)
	expect(parts[4].n).to_be(2)
	expect(parts[5].col).to_be(8)
end)

test("Talos panel: a click finds its cell, inside the screen whatever the point", function()
	local cell = { w = 10, h = 20, size = 12 }
	local col, row = Grid.at(FRAME, cell, 25, 21)
	expect(col).to_be(3)
	expect(row).to_be(2)
	col, row = Grid.at(FRAME, cell, -5, 900)
	expect(col).to_be(1)
	expect(row).to_be(2)
end)

test("Talos panel: reversed and dim runs take the terminal's own colours", function()
	local fg, bg = Grid.inks({ t = "a", r = 1 }, FRAME)
	expect(fg).to_be("#000000")
	expect(bg).to_be("#ffffff")
	expect((Grid.inks({ t = "a", d = 1 }, FRAME))).to_be("#999999")
end)

test("Talos panel: keys go by the terminal's names; the window's shortcuts stay the window's", function()
	expect(Grid.key({ key = "ArrowDown" })).to_be("down")
	expect(Grid.key({ key = "Tab", shift = true })).to_be("shift+tab")
	expect(Grid.key({ key = "è" })).to_be("è")
	expect(Grid.key({ key = "c", ctrl = true })).to_be_nil()
	expect(Grid.key({ key = "Shift" })).to_be_nil()
end)

test("Talos picker: models, efforts and saved chats become rows, the present one marked", function()
	local models = Rows.rows_of("model", { model = "a/uno", models = { "a/uno", "b/due/tre" } }, "default")
	expect(models[1].current).to_be(true)
	expect(models[2].label).to_be("due/tre")
	expect(models[2].detail).to_be("b")
	local efforts = Rows.rows_of("effort", { effort = "high", efforts = { "", "high" } }, "default")
	expect(efforts[1].value).to_be("default")
	expect(efforts[2].current).to_be(true)
	local chats = Rows.rows_of("resume", { sessions = { { id = "s1", title = "Ridisegno" }, { id = "s2", title = "" } } }, "default")
	expect(chats[1].label).to_be("Ridisegno")
	expect(chats[2].label).to_be("s2")
	expect(#Rows.rows_of("model", nil, "default")).to_be(0)
	expect(#Rows.matching(models, "B tre")).to_be(1)
	expect(#Rows.matching(models, "")).to_be(2)
end)
