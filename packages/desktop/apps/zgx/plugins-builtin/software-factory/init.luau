--!strict

local zeron = require("./zeron")("software-factory")
local Runner = require("./runner")(zeron)
local Shelf = require("./shelf")(zeron, Runner)
local Crew = require("./crew")(zeron, Runner, Shelf)
local Plans = require("./plans")(zeron, Runner, Crew)
local Page = require("./page")(zeron, { Runner = Runner, Shelf = Shelf, Crew = Crew, Plans = Plans })

zeron.page {
	id = "factory",
	title = zeron.t("title"),
	icon = "users-group-rounded",
	build = function(): Node
		return Page {}
	end,
}

Shelf.begin()
Crew.begin()
Plans.begin()
Runner.begin()
