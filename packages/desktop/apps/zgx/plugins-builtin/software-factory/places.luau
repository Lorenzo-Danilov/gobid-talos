--!strict

local EmptyState = require("@ds/empty_state")

export type Room = {
	company: () -> any,
	place: State<string>,
	factory: State<string>,
	project: () -> string,
	cards: () -> { any },
	person: () -> (string, boolean),
	folder: () -> string,
	query: State<string>,
	agent: State<{ factory: string, role: string }>,
	file: State<any>,
	stage: any,
	step: (task: any, id: string) -> any,
	now: () -> number,
	today: (made: string?) -> number,
	wide: () -> boolean,
	tight: () -> boolean,
	pill: () -> Node,
	go: (where: string) -> (),
	enter: (id: string, card: any?) -> (),
	open_task: (id: string) -> (),
	brain: (op: string, text: string, shelf: string) -> (),
	lead: (id: string, name: string, title: string) -> (),
	hire: (preset: any?) -> (),
	team: (id: string) -> (),
	let_go: (factory: string, role: string) -> (),
	refresh: () -> (),
	rules: () -> (),
}

return function(zeron: any, kit: any): any
	local Runner = kit.Runner
	local company = require("./company")
	local Agents = require("./agents")(zeron, kit)
	local Artifacts = require("./artifacts")(zeron, kit)
	local Brain = require("./brain")(zeron, kit)
	local Chart = require("./chart")(zeron, Runner)
	local Desk = require("./desk_page")(zeron, kit)
	local FileView = require("./file_view")(zeron, kit)
	local Home = require("./home")(zeron, Runner)
	local Market = require("./market")(zeron, kit)
	local Room = require("./factory")(zeron, Runner)

	return function(room: Room): Node
		local function factories(): { any }
			local made = room.company()
			return if made then company.factories(made) else {}
		end
		local function named(role: string): string
			local made = room.company()
			return if made then company.known_as(made, role) else role
		end
		local function meet(factory: string, role: string)
			room.agent:set({ factory = factory, role = role })
			room.go("agents")
		end
		local function ask_about(file: any)
			meet(file.factory, file.role)
		end
		local function show_file(file: any)
			room.go("artifacts")
			Runner.ask({ op = "files", path = Runner.path(file.project), files = { file.path } }):after(function(answer: any)
				local found = answer.files[1]
				if found then
					local whole = table.clone(found)
					whole.project, whole.factory, whole.role, whole.chat, whole.title = file.project, file.factory, file.role, file.chat, file.title
					room.file:set(whole)
				else
					Runner.warn(zeron.s("files.gone"))
				end
			end, Runner.warn)
		end

		local BUILD: { [string]: (at: any) -> Node } = {}

		function BUILD.home(at: any): Node
			local name, known = room.person()
			return Home {
				cards = room.cards,
				factories = company.factories(at.company),
				on_enter = function(id: string)
					room.enter(id)
				end,
				person = name,
				known = known,
				name = named,
				step = room.step,
				now = room.now,
				today = room.today,
				tight = room.tight,
				on_open = room.open_task,
			}
		end

		function BUILD.factory(at: any): Node
			local made = at.company
			local chosen = company.factory(made, at.factory)
			if #chosen.workflows == 0 then
				return EmptyState { icon = "list", title = zeron.t("empty.no_flow_title"), body = zeron.t("empty.no_flow_body") }
			end
			return Room {
				made = chosen,
				roles = company.in_order(chosen),
				cards = room.cards,
				memory = ui.computed(function(): { string }
					return Runner.brain:get().learnings or {}
				end),
				name = function(role: string): string
					return company.role_name(made, chosen.id, role)
				end,
				step = room.step,
				now = room.now,
				wide = room.wide,
				tight = room.tight,
				on_open = room.open_task,
				on_back = function()
					room.go("chart")
				end,
				on_remember = function(text: string)
					room.brain("remember", text, "learnings")
				end,
				on_forget = function(text: string)
					room.brain("forget", text, "learnings")
				end,
			}
		end

		function BUILD.chart(at: any): Node
			return Chart {
				factories = company.factories(at.company),
				cards = room.cards,
				person = (room.person()),
				roles = company.in_order,
				query = room.query,
				tight = room.tight,
				pill = room.pill,
				today = room.today,
				on_enter = room.enter,
				on_lead = room.lead,
				on_needs = function()
					room.go("home")
				end,
				on_brain = function()
					room.go("brain")
				end,
			}
		end

		function BUILD.agents(_at: any): Node
			return Agents {
				project = room.project(),
				factories = factories,
				cards = room.cards,
				chosen = room.agent,
				wide = room.wide,
				tight = room.tight,
				now = room.now,
				on_enter = room.enter,
				on_hire = room.hire,
				on_let_go = room.let_go,
				on_brain = room.brain,
				on_file = show_file,
			}
		end

		function BUILD.brain(_at: any): Node
			return Brain {
				factories = factories,
				person = (room.person()),
				tight = room.tight,
				on_chart = function()
					room.go("chart")
				end,
				on_brain = room.brain,
				on_agent = meet,
			}
		end

		function BUILD.artifacts(_at: any): Node
			return ui.presence(function(): any
				return room.file:get() or false
			end, function(file: any): Node
				if file then
					return FileView { file = file, name = named, on_agent = ask_about, on_close = function()
						room.file:set(nil)
					end }
				end
				return Artifacts { project = room.project(), name = named, tight = room.tight, now = room.now, on_agent = ask_about, on_file = function(one: any)
					room.file:set(one)
				end }
			end, { w_full = true, h_full = true, mode = "wait", enter = { opacity = { 0, 1 }, duration = 160 }, exit = { opacity = 0, duration = 60 } })
		end

		function BUILD.market(_at: any): Node
			return Market { factories = factories, on_hire = room.hire, on_team = room.team, on_enter = room.enter, on_agent = meet }
		end

		function BUILD.settings(_at: any): Node
			return Desk("settings", { folder = room.folder(), on_go = room.go, on_refresh = room.refresh, on_rules = room.rules })
		end

		function BUILD.report(_at: any): Node
			return Desk("report", { on_go = room.go })
		end

		local WHOLE: { [string]: boolean } = { home = true, chart = true, factory = true }

		return ui.presence(function(): any
			local made, where = room.company(), room.place:get()
			if WHOLE[where] then
				return if made then { company = made, place = where, factory = room.factory:get() } else nil
			end
			return { place = where, project = room.project() }
		end, function(at: any): Node
			return room.stage.show(at.place, BUILD[at.place](at))
		end, { w_full = true, h_full = true, enter = room.stage.enter, exit = room.stage.exit })
	end
end
