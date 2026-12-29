--!strict

local Icon = require("@ds/icon")
local Text = require("@ds/text")
local locale = require("@ds/locale")
local motion = require("@ds/motion")
local faces = require("./faces")
local look = require("./look")

local AT_WORK: { [string]: boolean } = { working = true, checking = true }

return function(zeron: any, Runner: any): any
	local Live = require("./live")(zeron, Runner)
	local Ways = require("./ways")(zeron, Runner)

	local function greeting(): string
		local hour = (os.date("*t") :: any).hour
		return if hour < 5 or hour >= 18 then "evening" elseif hour < 12 then "morning" else "afternoon"
	end

	return ui.component(function(props: {
		cards: () -> { any },
		factories: { any },
		on_enter: (id: string) -> (),
		person: string,
		known: boolean,
		name: (role: string) -> string,
		step: (task: any, id: string) -> any,
		now: () -> number,
		today: () -> number,
		tight: () -> boolean,
		on_open: (id: string) -> (),
	}): Node
		local function pick(...: string): { any }
			local lanes = { ... }
			local out = {}
			for _, card in props.cards() do
				if table.find(lanes, card.lane) then
					table.insert(out, card)
				end
			end
			return out
		end
		local needs = ui.computed(function(): { any }
			return pick("needs_person")
		end)
		local busy = ui.computed(function(): { any }
			return pick("working", "checking")
		end)
		local done = ui.computed(function(): { any }
			local rows = Runner.rows:peek()
			local out = {}
			for _, card in pick("done") do
				local row = rows[card.id]
				if row and os.date("%Y-%m-%d", row.moved) == os.date("%Y-%m-%d", props.now()) then
					table.insert(out, card)
				end
			end
			table.sort(out, function(a, b)
				return rows[a.id].moved > rows[b.id].moved
			end)
			return out
		end)

		local function wait_text(id: string): string
			local row = Runner.rows:get()[id]
			local wait = if row then row.task.state.wait else nil
			if not wait then
				return ""
			end
			return if wait.about and wait.about ~= "" then wait.about else zeron.s(`wait.{wait.why}`)
		end

		local function age(id: string): Node
			return Text { function(): string
				local row = Runner.rows:get()[id]
				return if row then locale.ago_short(props.now() - row.moved) else ""
			end, style = "label", tone = "tertiary", shrink = 0 }
		end

		local function progress(share: () -> number): Node
			return ui.div {
				w = 48,
				h = 4,
				shrink = 0,
				rounded = "$radius.full",
				bg = "$border",
				overflow = "hidden",
				aria_hidden = true,
				ui.div { h = 4, rounded = "$radius.full", bg = "$text.primary", w = function(): string
					return `{math.floor(100 * math.clamp(share(), 0, 1))}%`
				end },
			}
		end

		local function share_of(card: any): number
			return (card.at + 0.6) / math.max(1, card.of)
		end

		local function boxed(icon: any): Node
			return ui.overlay { w = 28, h = 28, shrink = 0, rounded = 7, items = "center", justify = "center", bg = "$hover", border = 1, border_color = "$border.subtle", color = "$text.secondary", Icon { name = icon, size = 14 } }
		end

		local function entry(lead: Node, title: string, line: () -> string, trail: Node?, on_click: () -> ()): Node
			return ui.row {
				w_full = true,
				gap = "$space.2",
				py = 9,
				items = "center",
				ui.button(look.plain {
					label = title,
					grow = 1,
					min_w = 0,
					items = "center",
					justify = "start",
					gap = "$space.3",
					on_click = on_click,
					lead,
					ui.column {
						grow = 1,
						min_w = 0,
						items = "start",
						ui.text { title, literal = true, text_size = "$font.size.md", line_height = 18, weight = 600, truncate = true, w_full = true },
						Text { line, style = "caption", tone = "secondary", truncate = true, w_full = true },
					},
				}),
				trail,
			}
		end

		local function item(card: any, kind: string): Node
			local lead = if kind == "done"
				then boxed("check")
				elseif card.role then faces.Face { id = card.role, size = 28, bare = true, mood = function(): string
					return if kind == "needs" then "still" else "working"
				end }
				else faces.Person { name = props.person, size = 28 }
			local function line(): string
				if kind == "needs" then
					return wait_text(card.id)
				elseif kind == "done" then
					return card.workflow
				end
				return Live.now(card.id) or zeron.s("card.working", { role = if card.role then props.name(card.role) else "" })
			end
			local trail = if kind == "needs"
				then Ways { id = card.id, step = props.step, on_open = props.on_open, short = true }
				elseif kind == "done" then age(card.id)
				else progress(function(): number
					for _, now in props.cards() do
						if now.id == card.id then
							return share_of(now)
						end
					end
					return 0
				end)
			return entry(lead, card.title, line, trail, function()
				props.on_open(card.id)
			end)
		end

		local function at_work(made: any): { any }
			local out = {}
			for _, card in props.cards() do
				if card.factory == made.id and AT_WORK[card.lane] then
					table.insert(out, card)
				end
			end
			return out
		end

		local function places(): Node
			local list: { [any]: any } = { w_full = true }
			for _, made in props.factories do
				table.insert(list, ui.show(function(): boolean
					return #at_work(made) > 0
				end, function(): Node
					return entry(boxed("widget"), made.title, function(): string
						return zeron.s("home.on_it", { n = #at_work(made) })
					end, progress(function(): number
						local all, sum = at_work(made), 0
						for _, card in all do
							sum += share_of(card)
						end
						return sum / math.max(1, #all)
					end), function()
						props.on_enter(made.id)
					end)
				end))
			end
			return ui.column(list :: any)
		end

		local function panel(kind: string, list: any, weight: number): Node
			return ui.column {
				id = `factory-home-{kind}`,
				grow = weight,
				basis = function(): any
					return if props.tight() then "100%" else 0
				end,
				min_w = 0,
				min_h = 160,
				px = "$space.4",
				py = "$space.3",
				rounded = 16,
				border = 1,
				border_color = "$border",
				bg = "$surface.base",
				ui.row {
					w_full = true,
					h = 28,
					mb = "$space.2",
					gap = "$space.2",
					items = "center",
					Text { zeron.t(`home.{kind}`), style = "body", weight = 600 },
					Text { function(): string
						return tostring(#list:get())
					end, style = "caption", tone = "secondary" },
				},
				ui.scroll { w_full = true, grow = 1, min_h = 0, ui.column { w_full = true,
				ui.show(function(): boolean
					return #list:get() == 0
				end, function(): Node
					return Text { zeron.t(`home.no_{kind}`), style = "caption", tone = "tertiary", wrap = true, py = "$space.2" }
				end),
				if kind == "busy" then places() else nil,
				ui.each(list, function(card: any): Node
					return item(card, kind)
				end, {
					key = function(card: any): string
						return card.id
					end,
					w_full = true,
					animate = motion.layout({ duration = 280, ease = "out(3)" }),
					enter = motion.transition({ opacity = { 0, 1 }, y = { 10, 0 }, duration = 260, ease = "out(3)" }),
					exit = motion.transition({ opacity = 0, scale = 0.97, duration = 140 }),
				} :: any),
				} },
			}
		end

		local function fact(lead: Node, n: () -> number, words: string): Node
			return ui.row {
				gap = 7,
				items = "center",
				lead,
				ui.text { function(): string
					return tostring(n())
				end, literal = true, text_size = "$font.size.md", weight = 600 },
				Text { zeron.s(words), style = "body", tone = "secondary" },
			}
		end

		local hello = zeron.s(`home.{greeting()}`)
		local function title(text: any, ink: string): Node
			return ui.text { text, literal = true, text_size = 30, line_height = 38, weight = 600, letter_spacing = -0.9, color = ink }
		end
		local function sheet(narrow: boolean): Node
			return ui.column {
				id = "factory-home",
				w_full = true,
				h_full = not narrow,
				p = "$space.5",
				gap = "$space.5",
				ui.column {
					w_full = true,
					gap = "$space.2",
					ui.row {
						w_full = true,
						flex_wrap = true,
						gap_x = 9,
						items = "baseline",
						title(if props.known then `{hello}, {props.person}.` else `{hello}.`, "$text.primary"),
						title(function(): string
							return zeron.s("home.waiting", { n = #needs:get() })
						end, "$text.tertiary"),
					},
					ui.row {
						w_full = true,
						gap = "$space.4",
						flex_wrap = true,
						fact(look.dot("$warning"), function(): number
							return #needs:get()
						end, "home.fact_needs"),
						fact(look.dot("$success"), function(): number
							return #busy:get()
						end, "home.fact_busy"),
						fact(ui.div { color = "$text.secondary", Icon { name = "check", size = 13 } }, props.today, "home.fact_done"),
					},
				},
				ui.row {
					w_full = true,
					grow = 1,
					min_h = 0,
					gap = "$space.3",
					items = "stretch",
					flex_wrap = narrow,
					panel("needs", needs, 1.16),
					panel("busy", busy, 1),
					panel("done", done, 0.9),
				},
			}
		end
		return ui.presence(function(): string
			return if props.tight() then "narrow" else "wide"
		end, function(now: string): Node
			return if now == "narrow" then ui.scroll { w_full = true, h_full = true, sheet(true) } else sheet(false)
		end, { w_full = true, h_full = true })
	end)
end
