--!strict

local Dialog = require("@ds/dialog").Dialog
local Icon = require("@ds/icon")
local SearchField = require("@ds/search_field")
local Tabs = require("@ds/tabs")
local Text = require("@ds/text")
local faces = require("./faces")
local look = require("./look")
local parts = require("./parts")

local AREAS = { "work", "customers", "making", "numbers" }

return function(zeron: any, kit: any): any
	local Runner = kit.Runner
	local market = ui.state("factory.market", nil :: any)

	return ui.component(function(props: {
		factories: () -> { any },
		on_hire: (preset: any?) -> (),
		on_team: (id: string) -> (),
		on_enter: (id: string) -> (),
		on_agent: (factory: string, role: string) -> (),
	}): Node
		local tab = ui.use_state("all")
		local find = ui.use_state("")
		local seen = ui.use_state(false)
		local about = ui.use_state(nil :: any)

		ui.effect(function()
			if market:peek() == nil then
				Runner.ask({ op = "market" }):after(function(answer: any)
					market:set(answer)
				end, Runner.warn)
			end
		end)

		local function home_of(role: string): string?
			for _, made in props.factories() do
				for _, one in made.roles do
					if one.id == role then
						return made.id
					end
				end
			end
			return nil
		end
		local function here(id: string): boolean
			for _, made in props.factories() do
				if made.id == id then
					return true
				end
			end
			return false
		end
		local function hit(...: string): boolean
			local wanted = string.lower(find:get())
			return wanted == "" or string.find(string.lower(table.concat({ ... }, " ")), wanted, 1, true) ~= nil
		end

		local function teams(): { any }
			local out = {}
			for _, team in (market:get() or { teams = {} }).teams do
				if hit(team.title, team.goal) and (tab:get() == "all" or tab:get() == "teams") then
					table.insert(out, team)
				end
			end
			return out
		end
		local function agents(): { any }
			local out = {}
			for _, agent in (market:get() or { agents = {} }).agents do
				if hit(agent.name, agent.does) and (tab:get() == "all" or tab:get() == agent.area) then
					table.insert(out, agent)
				end
			end
			return out
		end
		local function mine(): { any }
			local out = {}
			if tab:get() == "mine" then
				for _, made in props.factories() do
					for _, role in made.roles do
						if hit(role.name, role.does) then
							table.insert(out, { factory = made.id, home = made.title, role = role })
						end
					end
				end
			end
			return out
		end

		local function show_team(team: any)
			about:set(team)
			seen:set(true)
		end

		local function link(label: string, on_click: () -> ()): Node
			return ui.button(look.plain { label = label, gap = 5, h = 24, items = "center", hover = { color = "$text.secondary" }, on_click = on_click, ui.text { label, literal = true, text_size = "$font.size.md", weight = 600 }, Icon { name = "arrow-right", size = 13 } })
		end

		local function box(name: string, ...: Node): Node
			return ui.column {
				label = name,
				role = "group",
				w_full = true,
				p = "$space.4",
				gap = "$space.2",
				rounded = 14,
				border = 1,
				border_color = "$border",
				bg = "$surface.base",
				hover = { border_color = "$border.strong" },
				...,
			}
		end

		local function words(title: string, text: string): Node
			return ui.column { w_full = true, grow = 1, gap = 3, ui.text { title, literal = true, text_size = 14, line_height = 20, weight = 600 }, ui.text { text, literal = true, text_size = "$font.size.md", line_height = 19, wrap = true, lines = 3, w_full = true, color = "$text.secondary" } }
		end

		local function crew(team: any, size: number): Node
			local row: { [any]: any } = { gap = 8, shrink = 0, items = "center" }
			for _, agent in team.agents do
				table.insert(row, faces.Face { id = agent.id, size = size, bare = true })
			end
			return ui.row(row :: any)
		end

		local function team_card(team: any): Node
			return box(
				team.title,
				crew(team, 36),
				Text { zeron.s("chart.agents", { n = #team.agents }), style = "caption", tone = "tertiary", pt = "$space.2" },
				words(team.title, team.goal),
				ui.row {
					w_full = true,
					pt = "$space.1",
					items = "center",
					justify = "between",
					ui.show(function(): boolean
						return here(team.id)
					end, function(): Node
						return link(zeron.s("market.open"), function()
							props.on_enter(team.id)
						end)
					end, function(): Node
						return link(zeron.s("market.add_team"), function()
							props.on_team(team.id)
						end)
					end),
					ui.button(look.plain { label = zeron.s("market.see"), h = 24, items = "center", color = "$text.tertiary", hover = { color = "$text.primary" }, on_click = function()
						show_team(team)
					end, ui.text { zeron.s("market.see"), literal = true, text_size = "$font.size.sm" } }),
				}
			)
		end

		local function agent_card(agent: any): Node
			return box(
				agent.name,
				ui.row { w_full = true, items = "center", faces.Face { id = agent.id, size = 36, bare = true }, ui.div { grow = 1 }, Text { zeron.s(`market.{agent.area}`), style = "caption", tone = "tertiary" } },
				words(agent.name, agent.does),
				ui.row {
					w_full = true,
					pt = "$space.1",
					ui.show(function(): boolean
						return home_of(agent.id) ~= nil
					end, function(): Node
						return ui.button(look.plain { label = zeron.s("market.works_here"), h = 24, gap = 6, items = "center", color = "$success", on_click = function()
							props.on_agent(home_of(agent.id) or "main", agent.id)
						end, Icon { name = "check", size = 13 }, ui.text { zeron.s("market.works_here"), literal = true, text_size = "$font.size.md", weight = 500 } })
					end, function(): Node
						return link(zeron.s("market.add_agent"), function()
							props.on_hire(agent)
						end)
					end),
				}
			)
		end

		local function own_card(it: any): Node
			return box(it.role.name, ui.row { w_full = true, items = "center", faces.Face { id = it.role.id, size = 32, bare = true }, ui.div { grow = 1 }, Text { it.home, style = "caption", tone = "tertiary" } }, words(it.role.name, it.role.does), ui.row { w_full = true, pt = "$space.1", link(zeron.s("market.talk"), function()
				props.on_agent(it.factory, it.role.id)
			end) })
		end

		local function cards(list: () -> { any }, build: (it: any) -> Node, key: (it: any) -> string): Node
			return ui.each(ui.computed(list), build, { key = key, w_full = true, grid = true, cols = "repeat(auto-fill, minmax(256, 1fr))", gap = "$space.3" } :: any)
		end

		local function section(title: string, line: string, list: () -> { any }, body: Node): Node
			return ui.show(function(): boolean
				return #list() > 0
			end, function(): Node
				return ui.column { w_full = true, gap = "$space.3", ui.column { w_full = true, gap = 2, ui.text { title, literal = true, text_size = 15, line_height = 21, weight = 600 }, Text { line, style = "caption", tone = "secondary" } }, body }
			end)
		end

		local function idea(): any
			if tab:get() ~= "all" or find:get() ~= "" then
				return nil
			end
			for _, team in teams() do
				local free = not here(team.id)
				for _, agent in team.agents do
					free = free and home_of(agent.id) == nil
				end
				if free then
					return team
				end
			end
			return nil
		end

		local function suggestion(): Node
			return ui.presence(idea, function(team: any): Node
				return ui.row {
					id = "factory-suggestion",
					w_full = true,
					p = "$space.5",
					gap = "$space.5",
					items = "center",
					rounded = 16,
					border = 1,
					border_color = "$border.strong",
					bg = "$zeron.menu.solid",
					crew(team, 44),
					ui.column { grow = 1, min_w = 0, gap = 4, ui.text { zeron.s("market.idea", { team = team.title }), literal = true, text_size = 15, line_height = 21, weight = 600, wrap = true }, Text { team.goal, style = "body", tone = "secondary", wrap = true } },
					parts.press { label = zeron.s("market.see"), tone = "ghost", on_click = function()
						show_team(team)
					end },
					parts.press { label = zeron.s("market.add_team"), tone = "primary", on_click = function()
						props.on_team(team.id)
					end },
				}
			end, { w_full = true })
		end

		local options = { { value = "all", label = zeron.s("market.all") }, { value = "teams", label = zeron.s("market.teams") }, { value = "mine", label = zeron.s("market.mine") } }
		for _, area in AREAS do
			table.insert(options, { value = area, label = zeron.s(`market.{area}`) })
		end

		local function nothing(): boolean
			return market:get() ~= nil and #teams() + #agents() + #mine() == 0
		end

		return ui.column {
			id = "factory-market",
			w_full = true,
			h_full = true,
			parts.head(zeron.s("place.market")),
			look.rule(),
			ui.scroll {
				w_full = true,
				grow = 1,
				min_h = 0,
				ui.column { w_full = true, items = "center", ui.column {
					w_full = true,
					max_w = 1120,
					px = "$space.5",
					pt = 24,
					pb = 32,
					gap = 24,
					ui.column {
						w_full = true,
						gap = "$space.3",
						ui.row { w_full = true, gap = "$space.3", items = "center", ui.div { grow = 1, min_w = 0, max_w = 640, SearchField { value = find, name = zeron.s("market.find"), placeholder = zeron.s("market.find"), w_full = true } }, ui.div { grow = 1 }, parts.press { label = zeron.s("hire.title"), icon = "plus", size = "md", on_click = function()
							props.on_hire(nil)
						end } },
						ui.scroll_x { w_full = true, h = 34, shrink = 0, Tabs { value = tab, options = options, look = "pill", label = zeron.s("place.market") } },
					},
					suggestion(),
					section(zeron.s("market.teams"), zeron.s("market.teams_about"), teams, cards(teams, team_card, function(it: any): string
						return it.id
					end)),
					section(zeron.s("market.agents"), zeron.s("market.agents_about"), agents, cards(agents, agent_card, function(it: any): string
						return it.id
					end)),
					section(zeron.s("market.mine"), zeron.s("market.mine_about"), mine, cards(mine, own_card, function(it: any): string
						return `{it.factory}/{it.role.id}`
					end)),
					ui.show(nothing, function(): Node
						return Text { zeron.t("find.none"), style = "body", tone = "tertiary" }
					end),
				} },
			},
			Dialog {
				open = seen,
				title = function(): string
					local team = about:get()
					return if team then team.title else ""
				end,
				size = "md",
				confirm = {
					label = function(): string
						local team = about:get()
						return zeron.s(if team and here(team.id) then "market.open" else "market.add_team")
					end,
					on_click = function()
						local team = about:peek()
						if here(team.id) then
							props.on_enter(team.id)
						else
							props.on_team(team.id)
						end
					end,
				},
				cancel = zeron.t("task.close"),
				build = function(): Node
					local team = about:peek()
					local list: { [any]: any } = { w_full = true, gap = "$space.3" }
					if not team then
						return ui.column(list :: any)
					end
					table.insert(list, Text { team.goal, style = "body", tone = "secondary", wrap = true })
					for _, agent in team.agents do
						table.insert(list, ui.row { w_full = true, gap = "$space.3", items = "center", faces.Face { id = agent.id, size = 32, bare = true }, ui.column { grow = 1, min_w = 0, Text { agent.name, style = "body", weight = 600 }, Text { agent.does, style = "caption", tone = "secondary", wrap = true } } })
					end
					table.insert(list, look.rule())
					for _, flow in team.flows do
						table.insert(list, ui.row { w_full = true, gap = "$space.3", items = "center", parts.tile("checklist", 32), ui.column { grow = 1, min_w = 0, Text { flow.name, style = "body", weight = 600 }, Text { flow.does, style = "caption", tone = "secondary", wrap = true } } })
					end
					return ui.column(list :: any)
				end,
			},
		}
	end)
end
