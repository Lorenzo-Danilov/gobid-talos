--!strict

local Button = require("@ds/button")
local Dropdown = require("@ds/dropdown")
local EmptyState = require("@ds/empty_state")
local Icon = require("@ds/icon")
local banner = require("@ds/banner")
local skeleton = require("@ds/skeleton")
local company_of = require("./company")
local look = require("./look")
local Stage = require("./stage")

local MAX_PROBLEMS = 4
local WIDE, TIGHT = 920, 760
local TICK_MS = 20000

return function(zeron: any, kit: any): any
	local Runner, Crew = kit.Runner, kit.Crew
	local Places = require("./places")(zeron, kit)
	local HireDialog = require("./hire_dialog")(zeron)
	local Finder = require("./finder")(zeron)
	local Frame = require("./frame")(zeron)
	local NewDialog = require("./new_dialog")(zeron)
	local TaskDialog = require("./task_dialog")(zeron, Runner)
	local kept = zeron.store("project", nil)

	local function person(): (string, boolean)
		local name = (zeron.context("profile") or {}).name
		local first = if type(name) == "string" then string.match(name, "%S+") else nil
		return first or zeron.s("you"), first ~= nil
	end

	local function problem_text(problem: any): string
		local about = problem.kind.about
		if type(about) == "table" then
			about = `{about.role or about.step}, {about.extension}`
		end
		return `{problem.page}: {zeron.s(`problem.{problem.kind.code}`, { about = about or "" })}`
	end

	return ui.component(function(_props: any): Node
		local project = ui.use_state(kept:peek() :: string?)
		local phase = ui.use_state("idle")
		local why = ui.use_state("")
		local company = ui.use_state(nil :: any)
		local problems = ui.use_state({} :: { any })
		local factory = ui.use_state("main")
		local place = ui.use_state("chart")
		local cards = ui.use_state({} :: { any })
		local agent = ui.use_state({ factory = "", role = "" })
		local file = ui.use_state(nil :: any)
		local hiring = ui.use_state(false)
		local preset = ui.use_state(nil :: any)
		local width = ui.use_state(1200)
		local query = ui.use_state("")
		local panel = ui.ref()
		local stage = Stage(place, panel)
		local clock = ui.use_state(os.time())
		local creating = ui.use_state(false)
		local opened = ui.use_state(nil :: string?)
		local loads, looks = 0, 0

		local path = ui.computed(function(): string?
			local id = project:get()
			return if id then Runner.path(id) else nil
		end)

		local function now(): number
			return math.max(clock:get(), os.time())
		end
		local function wide(): boolean
			return width:get() >= WIDE
		end
		local function tight(): boolean
			return width:get() < TIGHT
		end
		local function step(task: any, id: string): any
			local at = company:peek()
			return if at then company_of.step(company_of.flow(company_of.factory(at, task.factory), task.workflow), id) else nil
		end
		local function open_task(id: string)
			opened:set(id)
		end
		local function today(made: string?): number
			local day, n = os.date("%Y-%m-%d", now()), 0
			for _, row in Runner.rows:get() do
				if row.project == project:get() and row.task.state.is == "done" and (made == nil or row.task.factory == made) and os.date("%Y-%m-%d", row.moved) == day then
					n += 1
				end
			end
			return n
		end

		ui.effect(function()
			ui.every(TICK_MS, function()
				clock:set(os.time())
			end)
		end)
		ui.effect(function()
			ui.on_cleanup(Runner.watch())
			ui.on_cleanup(Crew.follow())
		end)

		local function load(quiet: boolean?)
			local at = path:peek()
			loads += 1
			local mine = loads
			if not at then
				phase:set("idle")
				return
			end
			if not quiet then
				phase:set("loading")
			end
			Runner.ask({ op = "open", path = at }):after(function(answer: any)
				if mine ~= loads then
					return
				end
				local was = factory:peek()
				ui.batch(function()
					company:set(answer.company)
					problems:set(answer.problems or {})
					if answer.company then
						factory:set(company_of.factory(answer.company, was).id)
						Runner.brain:set(answer.company.brain)
					end
					phase:set(if answer.company then "ready" else "none")
				end)
			end, function(error: any)
				if mine == loads then
					why:set(tostring(error))
					phase:set("failed")
				end
			end)
		end

		ui.effect(function()
			path:get()
			ui.after(0, function()
				load()
			end)
		end)

		ui.effect(function()
			local rows = Runner.rows:get()
			local at, id = path:get(), project:get()
			local made = company:get()
			looks += 1
			local mine = looks
			if not at or not id or not made then
				return
			end
			local tasks = {}
			for _, row in Runner.of(id, rows) do
				table.insert(tasks, row.saved)
			end
			Runner.ask({ op = "view", path = at, tasks = tasks }):after(function(answer: any)
				if mine == looks then
					cards:set(answer.cards)
					Runner.brain:set(answer.brain)
				end
			end, function(error: any)
				if mine == looks then
					Runner.trouble:set(tostring(error))
				end
			end)
		end)

		local function desk(asked: any, done: (answer: any) -> (), fail: ((why: any) -> ())?)
			local at = path:peek()
			asked.path = at
			Runner.ask(asked):after(function(answer: any)
				if path:peek() == at then
					done(answer)
				end
			end, fail or Runner.warn)
		end

		local function brain(op: string, text: string, shelf: string)
			desk({ op = op, text = text, shelf = shelf }, function(answer: any)
				Runner.brain:set(answer.brain)
			end)
		end

		local function waiting(): number
			local n = 0
			for _, card in cards:get() do
				if card.lane == "needs_person" then
					n += 1
				end
			end
			return n
		end

		local function go(where: string)
			if where == place:peek() then
				if where == "report" and phase:peek() ~= "ready" then
					place:set("chart")
				end
				return
			end
			file:set(nil)
			if where == "chart" and place:peek() == "factory" then
				stage.close()
			elseif where == "chart" then
				stage.reset()
			end
			place:set(where)
		end

		local function enter(id: string, card: any)
			if place:peek() == "factory" and factory:peek() == id then
				return
			end
			stage.open(card)
			ui.batch(function()
				factory:set(id)
				place:set("factory")
			end)
		end

		local function settled(answer: any)
			company:set(answer.company)
		end
		local function lead(id: string, name: string, title: string)
			desk({ op = "in_charge", factory = id, name = name, title = title }, settled)
		end
		local function hire(from: any?)
			preset:set(from)
			hiring:set(true)
		end
		local function team(id: string)
			desk({ op = "hire_team", team = id }, settled)
		end
		local function let_go(made: string, role: string)
			desk({ op = "let_go", factory = made, role = role }, function(answer: any)
				agent:set({ factory = "", role = "" })
				settled(answer)
			end)
		end

		local function ready_now(): boolean
			return phase:get() == "ready"
		end

		local function busy(): number
			local n = 0
			for _, card in cards:get() do
				if card.lane == "working" or card.lane == "checking" then
					n += 1
				end
			end
			return n
		end

		local function pill(): Node
			return ui.show(function(): boolean
				return waiting() > 0
			end, function(): Node
				return ui.button {
					id = "factory-waiting",
					h = 30,
					px = "$space.3",
					gap = "$space.2",
					shrink = 0,
					rounded = 9,
					border = 1,
					border_color = "$zeron.tone.warning.edge",
					bg = "$zeron.tone.warning.wash",
					color = "$warning",
					cursor = "pointer",
					items = "center",
					hover = { border_color = "$warning" },
					on_click = function()
						go("home")
					end,
					look.dot("$warning"),
					ui.text { function(): string
						return zeron.s("waiting", { n = waiting() })
					end, literal = true, text_size = "$font.size.md", weight = 500 },
				}
			end)
		end

		local function found(): { any }
			local made = company:get()
			local out = {}
			if not made then
				return out
			end
			for _, one in company_of.factories(made) do
				table.insert(out, { id = one.id, kind = "factory", title = one.title, about = zeron.s("chart.kind", { n = #one.roles }), factory = one.id })
				for _, role in one.roles do
					table.insert(out, { id = role.id, kind = "agent", title = role.name, about = `{one.title}, {role.does}`, factory = one.id })
				end
			end
			for _, card in cards:get() do
				table.insert(out, { id = card.id, kind = "task", title = card.title, about = card.workflow })
			end
			return out
		end

		local function projects(): Node
			return Dropdown {
				value = project,
				items = function()
					local items = {}
					for id, known in zeron.projects() do
						if known.here ~= false then
							table.insert(items, { value = id, label = known.name or id, project = id })
						end
					end
					table.sort(items, function(a, b)
						return a.label < b.label
					end)
					return items
				end,
				label = zeron.s("project"),
				icon = "folder",
				tone = "ghost",
				placeholder = zeron.s("choose_project"),
				search = zeron.s("search_projects"),
				on_choose = function(id: string)
					kept:set(id)
					ui.batch(function()
						project:set(id)
						cards:set({})
						agent:set({ factory = "", role = "" })
						file:set(nil)
						if place:peek() == "factory" then
							stage.reset()
							place:set("chart")
						end
					end)
				end,
			}
		end

		local function top(): Node
			return ui.row {
				w_full = true,
				h = 42,
				shrink = 0,
				px = "$space.2",
				gap = "$space.3",
				items = "center",
				z = 5,
				ui.row { grow = 1, basis = 0, min_w = 0, items = "center", projects() },
				ui.show(function(): boolean
					return ready_now() and not tight()
				end, function(): Node
					return Finder { all = found, on_open = function(it: any)
						if it.kind == "agent" then
							agent:set({ factory = it.factory, role = it.id })
							go("agents")
						elseif it.factory then
							enter(it.factory)
						else
							open_task(it.id)
						end
					end }
				end),
				ui.row {
					grow = 1,
					basis = 0,
					items = "center",
					justify = "end",
					ui.show(ready_now, function(): Node
						return Button {
							Icon { name = "plus", size = 13 },
							zeron.t("new.title"),
							id = "factory-new",
							tone = "secondary",
							size = "sm",
							disabled = function(): boolean
								local made = company:get()
								return made == nil or #company_of.factories(made) == 0
							end,
							on_click = function()
								creating:set(true)
							end,
						}
					end),
				},
			}
		end

		local function notices(): Node
			return ui.show(function(): boolean
				return Runner.trouble:get() ~= nil or #problems:get() > 0
			end, function(): Node
				return ui.column {
				w_full = true,
				shrink = 0,
				px = "$space.2",
				pb = "$space.2",
				gap = "$space.2",
				ui.show(function(): boolean
					return Runner.trouble:get() ~= nil
				end, function(): Node
					return banner.Callout {
						tone = "danger",
						title = zeron.t("trouble"),
						body = function(): string
							return Runner.trouble:get() or ""
						end,
						on_dismiss = function()
							Runner.trouble:set(nil)
						end,
					}
				end),
				ui.show(function(): boolean
					return #problems:get() > 0
				end, function(): Node
					return banner.Callout {
						tone = "warning",
						title = zeron.t("problems", {
							n = function(): number
								return #problems:get()
							end,
						}),
						body = function(): string
							local lines = {}
							for i, problem in problems:get() do
								if i <= MAX_PROBLEMS then
									table.insert(lines, problem_text(problem))
								end
							end
							return table.concat(lines, "\n")
						end,
					}
				end),
				}
			end)
		end

		local function places(): Node
			return Places {
				company = function(): any
					return company:get()
				end,
				place = place,
				factory = factory,
				project = function(): string
					return project:get() or ""
				end,
				cards = function(): { any }
					return cards:get()
				end,
				person = person,
				folder = function(): string
					return `{path:get() or ""}/factory`
				end,
				query = query,
				agent = agent,
				file = file,
				stage = stage,
				step = step,
				now = now,
				today = today,
				wide = wide,
				tight = tight,
				pill = pill,
				go = go,
				enter = enter,
				open_task = open_task,
				brain = brain,
				lead = lead,
				hire = hire,
				team = team,
				let_go = let_go,
				refresh = function()
					load(true)
				end,
				rules = Runner.pump_all,
			}
		end

		local function content(): Node
			return ui.presence(function(): string
				return if place:get() == "report" then "ready" else phase:get()
			end, function(now: string): Node
				if now == "ready" then
					return places()
				elseif now == "loading" then
					return ui.column { w_full = true, p = "$space.5", gap = "$space.3", skeleton.Row { lead = 24, title = 220, line = 140, trail = 48 }, skeleton.Row { lead = 24, title = 180, line = 160, trail = 48 } }
				elseif now == "failed" then
					return ui.div {
						w_full = true,
						p = "$space.5",
						banner.Callout {
							tone = "danger",
							title = zeron.s("empty.failed_title"),
							body = why:peek(),
							action = {
								label = zeron.s("empty.again"),
								on_click = function()
									load()
								end,
							},
						},
					}
				elseif now == "none" then
					return EmptyState {
						icon = "users-group-rounded",
						title = zeron.t("empty.none_title"),
						body = zeron.t("empty.none_body"),
						fill = true,
						action = {
							label = zeron.t("empty.create"),
							on_click = function()
								Runner.ask({ op = "starter", path = path:peek() }):after(function()
									load()
								end, function(error: any)
									why:set(tostring(error))
									phase:set("failed")
								end)
							end,
						},
					}
				end
				return EmptyState { icon = "folder", title = zeron.t("empty.choose_title"), body = zeron.t("empty.choose_body"), fill = true }
			end, { w_full = true, h_full = true, enter = { opacity = { 0, 1 }, duration = 160 }, exit = { opacity = 0, duration = 60 }, mode = "wait" })
		end

		return ui.column {
			id = "software-factory",
			w_full = true,
			h_full = true,
			theme = look.theme,
			bg = "$zeron.window",
			on_resize = function(size)
				local w = math.floor(size.w)
				if w > 0 and w ~= width:peek() then
					width:set(w)
				end
			end,
			top(),
			notices(),
			ui.row {
				w_full = true,
				grow = 1,
				min_h = 0,
				pr = "$space.2",
				Frame.Rail { ready = ready_now, place = place, waiting = waiting, unseen = function(): number
					return Crew.unseen(project:get())
				end, person = (person()), on_go = go },
				ui.div {
					ref = panel,
					relative = true,
					grow = 1,
					min_w = 0,
					h_full = true,
					rounded = 14,
					border = 1,
					border_color = "$border",
					bg = "$background",
					overflow = "hidden",
					content(),
				},
			},
			Frame.Foot { ready = ready_now, busy = busy, waiting = waiting },
			NewDialog {
				open = creating,
				factories = function(): { any }
					local made = company:get()
					return if made then company_of.factories(made) else {}
				end,
				chosen = function(): string?
					return if place:peek() == "factory" then factory:peek() else nil
				end,
				on_create = function(asked: any)
					Runner.create({ project = project:peek() :: any, factory = asked.factory, workflow = asked.workflow, title = asked.title, brief = asked.brief })
				end,
			},
			TaskDialog { open = opened, step = step },
			HireDialog {
				open = hiring,
				preset = preset,
				factories = function(): { any }
					local made = company:get()
					return if made then company_of.factories(made) else {}
				end,
				home = function(): string
					local made = company:get()
					return if agent:peek().factory ~= "" then agent:peek().factory elseif made then company_of.factories(made)[1].id else "main"
				end,
				on_hire = function(home: string, asked: any, done: () -> (), fail: (why: string) -> ())
					desk({ op = "hire", factory = home, agent = asked }, function(answer: any)
						ui.batch(function()
							settled(answer)
							agent:set({ factory = home, role = answer.role })
						end)
						done()
						go("agents")
					end, function(error: any)
						fail(tostring(error))
					end)
				end,
			},
		}
	end)
end
