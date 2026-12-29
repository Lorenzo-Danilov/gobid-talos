--!strict

local Icon = require("@ds/icon")
local Surface = require("@ds/surface")
local Text = require("@ds/text")
local SearchField = require("@ds/search_field")
local motion = require("@ds/motion")
local faces = require("./faces")
local look = require("./look")
local Tally = require("./tally")

local MIN_W, MAX_W = 186, 372
local CRAMPED = 224
local STEM = 13
local FACE, FACE_GAP = 22, 4
local TURN_MS = 2800
local AT_WORK: { [string]: boolean } = { working = true, checking = true }
local NEEDS: { [string]: boolean } = { needs_person = true }

return function(zeron: any, Runner: any): any
	local Live = require("./live")(zeron, Runner)
	local Lead = require("./lead")(zeron)

	local function line(props: any): Node
		props.bg = "$border.strong"
		props.pointer_events = "none"
		props.aria_hidden = true
		return ui.div(props)
	end

	local function joint(first: boolean, last: boolean): Node
		local function half(shown: boolean): Node
			return if shown then line { grow = 1, h = 1 } else ui.div { grow = 1, h = 1 }
		end
		return ui.column { w_full = true, items = "center", ui.row { w_full = true, half(not first), half(not last) }, line { w = 1, h = STEM } }
	end

	local function lead_of(made: any): any
		for _, person in made.people do
			if person.runs then
				return person
			end
		end
		return nil
	end

	return ui.component(function(props: {
		factories: { any },
		cards: () -> { any },
		person: string,
		roles: (made: any) -> { any },
		query: State<string>,
		today: (factory: string?) -> number,
		tight: () -> boolean,
		pill: () -> Node,
		on_enter: (id: string, card: any) -> (),
		on_needs: () -> (),
		on_brain: () -> (),
		on_lead: (factory: string, name: string, title: string) -> (),
	}): Node
		local query = props.query
		local turn = ui.use_state(0)
		local room = ui.use_state(1100)
		ui.effect(function()
			ui.every(TURN_MS, function()
				turn:set(turn:peek() + 1)
			end)
		end)

		local across = math.max(1, #props.factories)
		local led, most, agents, people, outside = false, 0, 0, 1, 0
		local teams: { [string]: { any } } = {}
		local guests: { [string]: { any } } = {}
		for _, made in props.factories do
			local inside, out = {}, {}
			for _, role in props.roles(made) do
				table.insert(if role.harness then out else inside, role)
			end
			teams[made.id], guests[made.id] = inside, out
			led = led or lead_of(made) ~= nil
			most = math.max(most, #inside)
			agents += #inside
			outside += #out
			people += #made.people
		end

		local function cramped(): boolean
			return room:get() / across < CRAMPED
		end

		local function count(factory: string?, lanes: { [string]: boolean }): number
			local n = 0
			for _, card in props.cards() do
				if (factory == nil or card.factory == factory) and lanes[card.lane] then
					n += 1
				end
			end
			return n
		end

		local function mood(factory: string, role: string): string
			local found = "idle"
			for _, card in props.cards() do
				if card.factory == factory and card.role == role then
					if card.lane == "needs_person" then
						return "needs"
					elseif AT_WORK[card.lane] then
						found = "working"
					end
				end
			end
			return found
		end

		local function first_wait(factory: string?): string?
			for _, card in props.cards() do
				if card.lane == "needs_person" and (factory == nil or card.factory == factory) then
					return card.title
				end
			end
			return nil
		end

		local function hit(...: string): boolean
			local wanted = string.lower(query:get())
			if wanted == "" then
				return true
			end
			for _, text in { ... } do
				if string.find(string.lower(text), wanted, 1, true) then
					return true
				end
			end
			return false
		end

		local function busy(factory: string): { any }
			local out = {}
			for _, card in props.cards() do
				if card.factory == factory and AT_WORK[card.lane] then
					table.insert(out, card)
				end
			end
			return out
		end

		local function ticker(made: any, shift: number): Node
			local function chosen(): any
				local all = busy(made.id)
				return if #all > 0 then all[(turn:get() + shift) % #all + 1] else nil
			end
			return ui.overlay {
				w_full = true,
				h = 22,
				items = "stretch",
				justify = "center",
				ui.presence(function(): string
					local card = chosen()
					return if card then card.id else ""
				end, function(id: string): Node
					local card = chosen()
					if not card or card.id ~= id then
						return Text { zeron.t("chart.quiet"), style = "caption", tone = "tertiary", truncate = true }
					end
					return ui.row {
						w_full = true,
						gap = "$space.2",
						items = "center",
						faces.Face { id = card.role or made.id, size = 20 },
						Text { function(): string
							return Live.now(id) or card.title
						end, style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
					}
				end, {
					w_full = true,
					enter = motion.transition({ opacity = { 0, 1 }, y = { 8, 0 }, duration = 260, ease = "out(3)" }),
					exit = motion.transition({ opacity = 0, y = -8, duration = 160 }),
					mode = "wait",
				} :: any),
			}
		end

		local function team(made: any): Node
			local list: { [any]: any } = {
				w_full = true,
				gap = FACE_GAP,
				flex_wrap = true,
				content = "start",
				min_h = function(): number
					local width = math.clamp(room:get() / across, MIN_W, MAX_W) - 40
					local per = math.max(1, math.floor((width + FACE_GAP) / (FACE + FACE_GAP)))
					local rows = math.max(1, math.ceil(most / per))
					return rows * FACE + (rows - 1) * FACE_GAP
				end,
			}
			for _, role in teams[made.id] do
				table.insert(list, ui.div {
					opacity = function(): number
						return if hit(role.name, made.title) then 1 else 0.2
					end,
					faces.Face {
						id = role.id,
						size = FACE,
						tooltip = `{role.name}: {role.does}`,
						mood = function(): string
							return mood(made.id, role.id)
						end,
					},
				})
			end
			return ui.row(list :: any)
		end

		local function factory_card(made: any): Node
			local ref = ui.ref()
			return Surface {
				id = `factory-unit-{made.id}`,
				kind = "raised",
				bg = look.paper("factory"),
				ref = ref,
				label = made.title,
				on_click = function()
					props.on_enter(made.id, ref.element)
				end,
				w_full = true,
				px = "$space.3",
				py = 11,
				gap = 9,
				rounded = 14,
				border_color = "$border.strong",
				hover = { border_color = "$text.tertiary" },
				opacity = function(): number
					if hit(made.title) then
						return 1
					end
					for _, role in made.roles do
						if hit(role.name) then
							return 1
						end
					end
					return 0.35
				end,
				ui.row {
					w_full = true,
					gap = "$space.3",
					items = "center",
					ui.overlay { w = 32, h = 32, shrink = 0, rounded = 8, bg = "$hover", items = "center", justify = "center", color = "$text.secondary", Icon { name = "widget", size = 16 } },
					ui.column {
						grow = 1,
						min_w = 0,
						ui.text { made.title, literal = true, text_size = 14, line_height = 20, weight = 600, truncate = true, w_full = true },
						Text { function(): string
							return zeron.s(if cramped() then "chart.agents" else "chart.kind", { n = #teams[made.id] })
						end, style = "caption", tone = "secondary", truncate = true },
					},
					Icon { name = "arrow-up-right", size = 13, color = "$text.secondary" },
				},
				team(made),
				ui.row {
					w_full = true,
					gap = "$space.4",
					items = "center",
					Tally { count = function(): number
						return count(made.id, AT_WORK)
					end, text = function(n: number): string
						return zeron.s("count.working", { n = n })
					end, tone = "$success", always = true },
					Tally { count = function(): number
						return count(made.id, NEEDS)
					end, text = function(n: number): string
						return if cramped() then tostring(n) else zeron.s("count.needs", { n = n })
					end, tone = "$warning" },
				},
				look.rule(),
				ui.column {
					w_full = true,
					gap = 4,
					ticker(made, 0),
					ui.text { function(): string
						local n = props.today(made.id)
						return if made.words.today then `{n} {made.words.today}` else zeron.s("chart.today", { n = n })
					end, literal = true, text_size = "$font.size.sm", color = "$text.primary", truncate = true },
				},
			}
		end

		local function member(who: any): Node
			return ui.row {
				w_full = true,
				px = "$space.3",
				py = 10,
				gap = "$space.3",
				items = "center",
				rounded = 14,
				border = 1,
				border_color = "$border",
				bg = look.paper("person"),
				faces.Person { name = who.name, size = 34 },
				ui.column { grow = 1, min_w = 0, Text { who.name, style = "body", weight = 600, truncate = true }, Text { who.title, style = "caption", tone = "secondary", truncate = true } },
			}
		end

		local function guest(made: any, role: any): Node
			local function now(): string
				local found = mood(made.id, role.id)
				if found == "working" then
					for _, card in busy(made.id) do
						if card.role == role.id then
							return Live.now(card.id) or card.title
						end
					end
				end
				return if found == "needs" then zeron.s("needs.title") else zeron.s("team.free")
			end
			return ui.column {
				w_full = true,
				px = "$space.3",
				py = 10,
				gap = "$space.2",
				rounded = 14,
				border = 1,
				border_color = look.paper("outside_edge"),
				bg = look.paper("outside"),
				tooltip = role.does,
				ui.row {
					w_full = true,
					gap = "$space.3",
					items = "center",
					ui.overlay { w = 34, h = 34, shrink = 0, rounded = 8, bg = look.paper("outside_tile"), color = look.paper("outside_ink"), items = "center", justify = "center", ui.text { look.initials(role.name), literal = true, text_size = 13, weight = 600 } },
					ui.column { grow = 1, min_w = 0, Text { role.name, style = "body", weight = 600, truncate = true }, Text { function(): string
						local maker = look.maker(role.harness)
						return if cramped() then maker else zeron.s("chart.outside", { from = maker })
					end, style = "caption", color = look.paper("outside_ink"), truncate = true } },
				},
				look.rule(),
				ui.row { w_full = true, gap = "$space.2", items = "center", look.dot(function(): string
					return if mood(made.id, role.id) == "working" then "$success" else "$text.tertiary"
				end), Text { now, style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true } },
			}
		end

		local function branch(i: number, made: any): Node
			local lead = lead_of(made)
			local list: { [any]: any } = {
				grow = 1,
				basis = 0,
				min_w = MIN_W,
				max_w = MAX_W,
				items = "center",
				joint(i == 1, i == across),
				ui.div {
					w_full = true,
					px = 8,
					Lead {
						made = made,
						person = lead,
						roles = teams[made.id],
						roomy = led,
						cramped = cramped,
						working = function(): number
							return count(made.id, AT_WORK)
						end,
						needs = function(): number
							return count(made.id, NEEDS)
						end,
						ticker = function(): Node
							return ticker(made, 1)
						end,
						on_save = function(name: string, title: string)
							props.on_lead(made.id, name, title)
						end,
					},
				},
				line { w = 1, h = STEM },
				ui.div { w_full = true, px = 8, factory_card(made) },
			}
			for _, who in made.people do
				if who ~= lead then
					table.insert(list, line { w = 1, h = STEM })
					table.insert(list, ui.div { w_full = true, px = 8, member(who) })
				end
			end
			for _, role in guests[made.id] do
				table.insert(list, line { w = 1, h = STEM })
				table.insert(list, ui.div { w_full = true, px = 8, guest(made, role) })
			end
			return ui.column(list :: any)
		end

		local function you(): Node
			local all = {}
			for _, made in props.factories do
				if teams[made.id][1] then
					table.insert(all, teams[made.id][1])
				end
			end
			return Surface {
				id = "factory-you",
				kind = "raised",
				bg = look.paper("person"),
				label = zeron.s("you"),
				on_click = props.on_needs,
				w = 226,
				px = "$space.3",
				py = 10,
				gap = "$space.2",
				rounded = 14,
				border_color = "$border.strong",
				hover = { border_color = "$text.tertiary" },
				ui.row {
					w_full = true,
					gap = "$space.3",
					items = "center",
					faces.Person { name = props.person, size = 34 },
					ui.column {
						grow = 1,
						min_w = 0,
						ui.row {
							w_full = true,
							gap = 6,
							items = "center",
							Text { props.person, style = "body", weight = 600, truncate = true },
							ui.div { px = 6, py = 2, rounded = 5, bg = "$hover", ui.text { zeron.s("you"), literal = true, text_size = 10, color = "$text.secondary" } },
						},
						Text { zeron.s("chart.yours", { n = #props.factories }), style = "caption", tone = "secondary", truncate = true },
					},
				},
				ui.row {
					w_full = true,
					gap = "$space.2",
					items = "center",
					faces.Stack { roles = all, size = 22 },
					Text { zeron.s("chart.agents", { n = agents }), style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
					Tally { count = function(): number
						return count(nil, AT_WORK)
					end, text = tostring, tone = "$success", always = true },
					Tally { count = function(): number
						return count(nil, NEEDS)
					end, text = tostring, tone = "$warning" },
				},
				look.rule(),
				ui.row {
					w_full = true,
					gap = "$space.2",
					items = "center",
					color = function(): string
						return if first_wait() then "$warning" else "$text.tertiary"
					end,
					look.dot(function(): string
						return if first_wait() then "$warning" else "$text.tertiary"
					end),
					ui.text { function(): string
						return first_wait() or zeron.s("home.no_needs")
					end, literal = true, text_size = "$font.size.sm", grow = 1, min_w = 0, truncate = true },
				},
			}
		end

		local row: { [any]: any } = { w_full = true, items = "start", justify = "center" }
		for i, made in props.factories do
			table.insert(row, branch(i, made))
		end

		local parts = {}
		if people > 1 then
			table.insert(parts, zeron.s("chart.people", { n = people }))
		end
		table.insert(parts, zeron.s("chart.agents", { n = agents }))
		table.insert(parts, zeron.s("chart.factories", { n = #props.factories }))
		if outside > 0 then
			table.insert(parts, zeron.s("chart.outsiders", { n = outside }))
		end

		return ui.column {
			relative = true,
			w_full = true,
			h_full = true,
			ui.canvas {
				absolute = true,
				left = 0,
				top = 0,
				right = 0,
				bottom = 0,
				opacity = 0.5,
				pointer_events = "none",
				aria_hidden = true,
				bg_grid = { step = 18, dot = 1.4, color = "$border.strong" },
				draw = function() end,
			},
			ui.row {
				w_full = true,
				h = 54,
				shrink = 0,
				px = "$space.4",
				gap = "$space.3",
				items = "center",
				ui.row {
					gap = 7,
					shrink = 0,
					items = "center",
					ui.button(look.plain { id = "factory-chart-up", label = zeron.s("place.brain"), color = "$text.secondary", hover = { color = "$text.primary" }, on_click = props.on_brain, ui.text { zeron.s("place.brain"), literal = true, text_size = 14, weight = 500 } }),
					ui.div { color = "$text.tertiary", Icon { name = "alt-arrow-right", size = 11 } },
					ui.text { zeron.s("place.chart"), literal = true, text_size = 14, weight = 600 },
				},
				Text { table.concat(parts, " · "), style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
				ui.show(function(): boolean
					return not props.tight()
				end, function(): Node
					return SearchField { value = query, name = zeron.s("chart.find"), placeholder = zeron.s("chart.find"), size = "sm", w = 214 }
				end),
				props.pill(),
			},
			ui.scroll {
				w_full = true,
				grow = 1,
				min_h = 0,
				ui.scroll_x {
					id = "factory-chart",
					w_full = true,
					min_h = "100%",
					on_resize = function(size)
						local w = math.floor(size.w)
						if w > 0 and w ~= room:peek() then
							room:set(w)
						end
					end,
					ui.column {
						w = function(): number
							return math.max(room:get(), across * MIN_W + 16)
						end,
						items = "center",
						px = 8,
						pb = "$space.4",
						you(),
						line { w = 1, h = STEM },
						ui.row(row :: any),
					},
				},
			},
		}
	end)
end
