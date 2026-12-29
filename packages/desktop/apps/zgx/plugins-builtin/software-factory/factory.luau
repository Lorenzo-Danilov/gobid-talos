--!strict

local Icon = require("@ds/icon")
local IconButton = require("@ds/icon_button").IconButton
local Text = require("@ds/text")
local TextField = require("@ds/text_field")
local motion = require("@ds/motion")
local faces = require("./faces")

local look = require("./look")
local Tally = require("./tally")

local SIDE = 222

return function(zeron: any, Runner: any): any
	local Board = require("./board")(zeron, Runner)
	local Live = require("./live")(zeron, Runner)

	local function part(wide: () -> boolean, title: any, ...: Node): Node
		return ui.column {
			w = function(): any
				return if wide() then "100%" else nil
			end,
			grow = function(): number
				return if wide() then 0 else 1
			end,
			basis = function(): any
				return if wide() then "auto" else 0
			end,
			min_w = 190,
			gap = 10,
			Text { title, style = "caption", tone = "secondary" },
			...,
		}
	end

	local function memory(props: any): Node
		local text = ui.use_state("")
		local fresh = ui.use_state({} :: { [string]: boolean })
		local function add()
			local said = string.gsub(string.gsub(text:peek(), "%s+", " "), "^%s*(.-)%s*$", "%1")
			if said == "" then
				return
			end
			fresh:set_key({ said }, true)
			props.on_remember(said)
			text:set("")
		end
		return part(
			props.wide,
			zeron.t("memory.title"),
			ui.show(function(): boolean
				return #props.memory:get() == 0
			end, function(): Node
				return Text { zeron.t("memory.empty"), style = "caption", tone = "tertiary", wrap = true }
			end),
			ui.each(props.memory, function(line: string): Node
				local over = ui.use_state(false)
				return ui.row {
					w_full = true,
					gap = "$space.2",
					items = "start",
					on_hover = function(on: boolean)
						over:set(on)
					end,
					ui.div { pt = 2, color = "$text.tertiary", Icon { name = "check", size = 12 } },
					ui.text { line, literal = true, text_size = "$font.size.sm", line_height = 17, wrap = true, grow = 1, min_w = 0 },
					ui.show(function(): boolean
						return fresh:get()[line] == true
					end, function(): Node
						return ui.text { zeron.s("memory.new"), text_size = "$font.size.xs", weight = 600, color = "$success" }
					end),
					ui.div {
						my = -5,
						opacity = function(): number
							return if over:get() then 1 else 0.2
						end,
						IconButton {
							icon = "close",
							label = zeron.s("memory.forget", { line = line }),
							tone = "quiet",
							size = "sm",
							on_click = function()
								props.on_forget(line)
							end,
						},
					},
				}
			end, {
				key = function(line: string): string
					return line
				end,
				w_full = true,
				gap = "$space.1",
				animate = motion.layout({ duration = 240, ease = "out(3)" }),
				enter = motion.transition({ opacity = { 0, 1 }, y = { -8, 0 }, duration = 260, ease = "out(3)" }),
				exit = motion.transition({ opacity = 0, duration = 120 }),
			} :: any),
			TextField {
				value = text,
				name = zeron.s("memory.add"),
				placeholder = zeron.s("memory.hint"),
				w_full = true,
				on_commit = add,
			}
		)
	end

	local Memory = ui.component(memory)

	local function working_here(props: any): Node
		local list: { [any]: any } = { w_full = true, gap = 11 }
		for _, role in props.roles do
			local function card(): any
				local found = nil
				for _, now in props.cards() do
					if now.role == role.id then
						if now.lane == "needs_person" then
							return now
						elseif now.lane == "working" or now.lane == "checking" then
							found = now
						end
					end
				end
				return found
			end
			local function needs(): boolean
				local now = card()
				return now ~= nil and now.lane == "needs_person"
			end
			table.insert(list, ui.row {
				w_full = true,
				gap = "$space.3",
				items = "center",
				tooltip = role.does,
				faces.Face { id = role.id, size = 26, mood = function(): string
					return if needs() then "needs" elseif card() then "working" else "idle"
				end },
				ui.column {
					grow = 1,
					min_w = 0,
					ui.text { role.name, literal = true, text_size = "$font.size.md", line_height = 17, weight = 600, truncate = true, w_full = true, color = function(): string
						return if needs() then "$warning" else "$text.primary"
					end },
					Text { function(): string
						local now = card()
						if not now then
							return zeron.s("team.free")
						end
						return if needs() then now.title else Live.now(now.id) or now.title
					end, style = "caption", truncate = true, w_full = true, color = function(): string
						return if needs() then "$warning" elseif card() then "$text.secondary" else "$text.tertiary"
					end },
				},
			})
		end
		return part(props.wide, zeron.t("team.title"), ui.column(list :: any))
	end

	local function screens(props: any): Node
		local busy = ui.computed(function(): { any }
			local out = {}
			for _, card in props.cards() do
				if card.lane == "working" or card.lane == "checking" then
					table.insert(out, card)
				end
			end
			return out
		end)
		return ui.column {
			w_full = true,
			gap = 10,
			ui.row {
				w_full = true,
				gap = "$space.2",
				items = "center",
				Icon { name = "monitor", size = 15, color = "$text.secondary" },
				Text { zeron.t("screens.title"), style = "body", weight = 600 },
				Text { function(): string
					return zeron.s("screens.count", { n = #busy:get() })
				end, style = "caption", tone = "tertiary", grow = 1, min_w = 0, truncate = true },
			},
			ui.each(busy, function(card: any): Node
				return ui.div {
					w = "100%",
					Live.Screen { id = card.id, role = card.role or card.factory, name = props.name(card.role or ""), title = card.title },
				}
			end, {
				key = function(card: any): string
					return card.id
				end,
				w_full = true,
				grid = true,
				cols = "repeat(auto-fill, minmax(208, 1fr))",
				gap = 10,
				enter = motion.transition({ opacity = { 0, 1 }, scale = { 0.94, 1 }, duration = 300, ease = "out(3)" }),
				exit = motion.transition({ opacity = 0, scale = 0.96, duration = 160 }),
			} :: any),
		}
	end

	return ui.component(function(props: {
		made: any,
		roles: { any },
		cards: () -> { any },
		memory: State<{ string }>,
		name: (role: string) -> string,
		step: (task: any, id: string) -> any,
		now: () -> number,
		wide: () -> boolean,
		tight: () -> boolean,
		on_open: (id: string) -> (),
		on_back: () -> (),
		on_remember: (text: string) -> (),
		on_forget: (text: string) -> (),
	}): Node
		local made = props.made
		local function mine(): { any }
			local out = {}
			for _, card in props.cards() do
				if card.factory == made.id then
					table.insert(out, card)
				end
			end
			return out
		end
		local tall = ui.use_state(0)
		local inside = 0
		for _, role in made.roles do
			inside += if role.harness then 0 else 1
		end
		local lead: any = nil
		for _, person in made.people do
			lead = lead or (if person.runs then person else nil)
		end
		local function count(...: string): number
			local lanes, n = { ... }, 0
			for _, card in mine() do
				if table.find(lanes, card.lane) then
					n += 1
				end
			end
			return n
		end

		local function head(): Node
			return ui.row {
				w_full = true,
				h = 54,
				shrink = 0,
				px = "$space.3",
				gap = "$space.3",
				items = "center",
				ui.button(look.plain {
					id = "factory-back",
					label = zeron.s("place.chart"),
					h = 30,
					px = "$space.3",
					gap = 6,
					items = "center",
					rounded = 8,
					bg = "$hover",
					hover = { bg = "$pressed" },
					on_click = props.on_back,
					Icon { name = "alt-arrow-left", size = 13 },
					ui.text { zeron.s("place.chart"), literal = true, text_size = "$font.size.md", weight = 500 },
				}),
				ui.overlay { w = 30, h = 30, shrink = 0, rounded = 8, bg = "$hover", items = "center", justify = "center", color = "$text.secondary", Icon { name = "widget", size = 15 } },
				ui.text { made.title, literal = true, text_size = 16, weight = 600, truncate = true, min_w = 0 },
				Text { zeron.s("chart.kind", { n = inside }), style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
				ui.show(function(): boolean
					return lead ~= nil and not props.tight()
				end, function(): Node
					return ui.row { gap = "$space.2", items = "center", mr = "$space.2", faces.Person { name = lead.name, size = 22 }, Text { zeron.s("lead.runs", { name = lead.name }), style = "caption" } }
				end),
				Tally { count = function(): number
					return count("working", "checking")
				end, text = function(n: number): string
					return zeron.s("count.working", { n = n })
				end, tone = "$success", always = true },
				Tally { count = function(): number
					return count("needs_person")
				end, text = function(n: number): string
					return zeron.s("count.needs", { n = n })
				end, tone = "$warning" },
			}
		end

		local function side(): Node
			return ui.div {
				display = "flex",
				direction = function(): any
					return if props.wide() then "column" else "row"
				end,
				flex_wrap = function(): boolean
					return not props.wide()
				end,
				gap = 26,
				shrink = 0,
				p = "$space.4",
				w = "100%",
				if made.goal ~= "" then part(props.wide, zeron.t("goal"), ui.text { made.goal, literal = true, text_size = 14, line_height = 20, weight = 600, wrap = true }) else nil,
				Memory { wide = props.wide, memory = props.memory, on_remember = props.on_remember, on_forget = props.on_forget },
				working_here { wide = props.wide, roles = props.roles, cards = mine },
			}
		end

		local function work(): Node
			return ui.column {
				w_full = true,
				min_h = function(): number
					return if props.wide() then tall:get() else 0
				end,
				p = "$space.3",
				gap = "$space.4",
				Board { cards = mine, name = props.name, step = props.step, now = props.now, words = made.words, tight = props.tight, on_open = props.on_open },
				screens { cards = mine, name = props.name },
			}
		end

		return ui.column {
			id = "factory-room",
			w_full = true,
			h_full = true,
			head(),
			look.rule(),
			ui.presence(function(): string
				return if props.wide() then "wide" else "narrow"
			end, function(now: string): Node
				if now == "narrow" then
					return ui.scroll { w_full = true, h_full = true, ui.column { w_full = true, side(), look.rule(), work() } }
				end
				return ui.row {
					w_full = true,
					h_full = true,
					ui.scroll { w = SIDE, h_full = true, shrink = 0, side() },
					ui.div { w = 1, h_full = true, shrink = 0, bg = "$border.subtle" },
					ui.scroll { grow = 1, min_w = 0, h_full = true, on_resize = function(size)
						local h = math.floor(size.h)
						if h > 0 and h ~= tall:peek() then
							tall:set(h)
						end
					end, work() },
				}
			end, { w_full = true, grow = 1, min_h = 0 }),
		}
	end)
end
