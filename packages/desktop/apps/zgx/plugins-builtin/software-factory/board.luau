--!strict

local Icon = require("@ds/icon")
local Surface = require("@ds/surface")
local Text = require("@ds/text")
local RollText = require("@ds/roll_text")
local motion = require("@ds/motion")
local faces = require("./faces")

local LANES = { "todo", "working", "checking", "needs_person", "done" }
local DONE_SHOWN = 3
local FLIGHT_MS = 620
local FLASH_MS = 1100

export type Card = { id: string, title: string, factory: string, workflow: string, step: string, role: string?, lane: string, at: number, of: number }

return function(zeron: any, Runner: any): any
	local Live = require("./live")(zeron, Runner)
	local Ways = require("./ways")(zeron, Runner)

	local function bar(card: () -> Card, first: Card): Node
		local ink = if first.role then faces.ink(first.role) else "$text.secondary"
		return ui.div {
			w_full = true,
			h = 3,
			rounded = "$radius.full",
			bg = "$border",
			overflow = "hidden",
			aria_hidden = true,
			ui.div {
				h = 3,
				rounded = "$radius.full",
				bg = ink,
				w = function(): string
					local now = card()
					return `{math.floor(100 * math.min(1, (now.at + 0.6) / math.max(1, now.of)))}%`
				end,
			},
		}
	end

	local function number(id: string): Node
		local row = Runner.rows:peek()[id]
		return ui.text { if row then `#{row.n}` else "", literal = true, text_size = "$font.size.xs", color = "$text.tertiary", shrink = 0 }
	end

	local function card_view(first: Card, live: () -> Card?, props: any): Node
		local function card(): Card
			return live() or first
		end
		local needs = first.lane == "needs_person"
		local works = first.lane == "working" or first.lane == "checking"
		local role = first.role
		local name = if role then props.name(role) else zeron.s("you")
		local function line(): string
			if needs then
				local row = Runner.rows:get()[first.id]
				local wait = if row then row.task.state.wait else nil
				if not wait then
					return ""
				end
				return if wait.about and wait.about ~= "" then wait.about else zeron.s(`wait.{wait.why}`)
			elseif first.lane == "done" then
				return first.workflow
			elseif first.lane == "todo" then
				return zeron.s("card.ready", { step = card().step })
			end
			return Live.now(first.id) or zeron.s("card.working", { role = name })
		end
		return Surface {
			class = "factory-card",
			kind = "raised",
			bg = "$zeron.menu.solid",
			layout_id = `factory-card-{first.id}`,
			layout_duration = motion.ms(FLIGHT_MS),
			layout_ease = "inOut(3)",
			on_click = function()
				props.on_open(first.id)
			end,
			label = first.title,
			w_full = true,
			px = 11,
			pt = 9,
			pb = if works then 7 else 10,
			gap = 7,
			rounded = 10,
			border_color = if needs then "$zeron.tone.warning.edge" else "$border",
			hover = { bg = "$zeron.menu.solid", border_color = if needs then "$warning" else "$border.strong" },
			ui.text { first.title, literal = true, text_size = "$font.size.md", line_height = 17, weight = 600, wrap = true, lines = 3, w_full = true, color = if needs then "$warning" else "$text.primary" },
			ui.row {
				w_full = true,
				gap = "$space.2",
				items = "center",
				if role
					then faces.Face { id = role, size = 19, mood = function(): string
						return if needs then "needs" elseif works then "working" else "still"
					end }
					else Icon { name = "user-rounded", size = 14, color = "$text.tertiary" },
				Text { name, style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
				number(first.id),
			},
			ui.row {
				w_full = true,
				gap = 6,
				items = "center",
				color = if first.lane == "done" then "$success" else "$text.secondary",
				if first.lane == "done" then Icon { name = "check", size = 12 } else nil,
				ui.text { line, text_size = "$font.size.sm", line_height = 16, literal = true, grow = 1, min_w = 0, lines = if needs then 3 else 1, wrap = needs, truncate = not needs },
			},
			if works then bar(card, first) else nil,
			if needs then Ways { id = first.id, step = props.step, on_open = props.on_open } else nil,
		}
	end

	return ui.component(function(props: {
		cards: () -> { Card },
		name: (role: string) -> string,
		step: (task: any, id: string) -> any,
		words: { [string]: string },
		tight: () -> boolean,
		on_open: (id: string) -> (),
	}): Node
		local known = ui.computed(function(): { [string]: Card }
			local out = {}
			for _, card in props.cards() do
				out[card.id] = card
			end
			return out
		end)
		local lanes = ui.computed(function(): { [string]: { Card } }
			local out: { [string]: { Card } } = {}
			for _, lane in LANES do
				out[lane] = {}
			end
			local rows = Runner.rows:peek()
			local list = table.clone(props.cards())
			table.sort(list, function(a, b)
				local first, second = rows[a.id], rows[b.id]
				local x, y = if first then first.moved else 0, if second then second.moved else 0
				if x == y then
					return a.id < b.id
				end
				return if a.lane == "done" and b.lane == "done" then x > y else x < y
			end)
			for _, card in list do
				table.insert(out[card.lane], card)
			end
			return out
		end)

		local landed = ui.use_state({} :: { [string]: number })
		local was: { [string]: string } = {}
		local begun, turn = false, 0
		local places = ui.computed(function(): string
			local list = {}
			for id, card in known:get() do
				table.insert(list, `{id}={card.lane}`)
			end
			table.sort(list)
			return table.concat(list, ";")
		end)
		ui.effect(function()
			places:get()
			local now = known:peek()
			local next_was: { [string]: string } = {}
			for id, card in now do
				next_was[id] = card.lane
				if begun and was[id] ~= card.lane then
					turn += 1
					local mine, lane = turn, card.lane
					ui.after(0, function()
						landed:set_key({ lane }, mine)
					end)
					ui.after(FLASH_MS, function()
						if landed:peek()[lane] == mine then
							landed:set_key({ lane }, 0)
						end
					end)
				end
			end
			was, begun = next_was, true
		end)

		local function lit(lane: string): boolean
			return (landed:get()[lane] or 0) ~= 0
		end

		local function lane_view(lane: string): Node
			local needs = lane == "needs_person"
			local function count(): number
				return #lanes:get()[lane]
			end
			local function waiting(): boolean
				return needs and count() > 0
			end
			local shown = ui.computed(function(): { Card }
				local all = lanes:get()[lane]
				return if lane == "done" and #all > DONE_SHOWN then table.move(all, 1, DONE_SHOWN, 1, {}) else all
			end)
			return ui.column {
				id = `factory-column-{lane}`,
				grow = 1,
				basis = function(): any
					return if props.tight() then "45%" else 0
				end,
				min_w = 0,
				p = 7,
				gap = "$space.2",
				rounded = 14,
				border = 1,
				z = function(): number
					return if lit(lane) then 1 else 0
				end,
				border_color = function(): string
					return if waiting() then "$zeron.tone.warning.edge" else "$border.subtle"
				end,
				bg = function(): string
					return if waiting() then "$zeron.tone.warning.wash" else "$surface.base"
				end,
				ui.row {
					w_full = true,
					px = 6,
					h = 24,
					gap = "$space.2",
					items = "center",
					Text { props.words[lane] or zeron.t(`lane.{lane}`), style = "body", weight = 600, grow = 1, min_w = 0, truncate = true, color = function(): string
						return if waiting() then "$warning" else "$text.primary"
					end },
					ui.row {
						px = 6,
						h = 18,
						min_w = 20,
						justify = "center",
						items = "center",
						rounded = "$radius.full",
						bg = function(): string
							return if lit(lane) then "$zeron.tone.success.edge" else "#00000000"
						end,
						color = function(): string
							return if lit(lane) then "$success" elseif waiting() then "$warning" else "$text.tertiary"
						end,
						RollText { function(): string
							return tostring(count())
						end, text_size = "$font.size.xs", weight = 600 },
					},
				},
				ui.each(shown, function(card: Card): Node
					return card_view(card, function(): Card?
						return known:get()[card.id]
					end, props)
				end, {
					key = function(card: Card): string
						return card.id
					end,
					w_full = true,
					gap = "$space.2",
					animate = motion.layout({ duration = 320, ease = "out(3)" }),
				} :: any),
				ui.show(function(): boolean
					return lane == "done" and count() > DONE_SHOWN
				end, function(): Node
					return Text { function(): string
						return zeron.s("lane.more", { n = count() - DONE_SHOWN })
					end, style = "label", tone = "tertiary", px = "$space.1" }
				end),
			}
		end

		local row: { [any]: any } = {
			id = "factory-board",
			w_full = true,
			grow = 1,
			min_h = 300,
			gap = 10,
			items = "stretch",
			flex_wrap = props.tight,
		}
		for _, lane in LANES do
			table.insert(row, lane_view(lane))
		end
		return ui.row(row :: any)
	end)
end
