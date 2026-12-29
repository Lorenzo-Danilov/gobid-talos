--!strict

local Dropdown = require("@ds/dropdown")
local Icon = require("@ds/icon")
local IconButton = require("@ds/icon_button").IconButton
local SearchField = require("@ds/search_field")
local Text = require("@ds/text")
local TextField = require("@ds/text_field")
local motion = require("@ds/motion")
local faces = require("./faces")
local icons = require("./icons")
local look = require("./look")
local parts = require("./parts")

local LIST, COLUMN = 232, 700
local NOTES = { "business", "customers", "voice", "learnings" }
local IS_NOTES: { [string]: boolean } = { business = true, customers = true, voice = true, learnings = true }
local AREAS = { "business", "customers", "people", "voice", "playbooks", "learnings" }

return function(zeron: any, kit: any): any
	local Runner = kit.Runner

	local function mark(area: string, size: number): Node
		if area == "business" then
			return icons { name = "shop", size = size }
		end
		local names: { [string]: any } = { customers = "chat-round-line", people = "users-group-rounded", voice = "volume-loud", playbooks = "checklist", learnings = "lightbulb-minimalistic", review = "inbox", overview = "widget", chart = "users-group-rounded" }
		return Icon { name = names[area], size = size }
	end

	local function boxed(area: string): Node
		return ui.div { w = 20, shrink = 0, display = "flex", justify = "center", color = "$text.secondary", mark(area, 15) }
	end

	return ui.component(function(props: {
		factories: () -> { any },
		person: string,
		tight: () -> boolean,
		on_chart: () -> (),
		on_brain: (op: string, text: string, shelf: string) -> (),
		on_agent: (factory: string, role: string) -> (),
	}): Node
		local area = ui.use_state("overview")
		local find = ui.use_state("")

		local function lines(shelf: string): { string }
			return Runner.brain:get()[shelf] or {}
		end

		local function people(): { any }
			local out = {}
			for _, made in props.factories() do
				for _, person in made.people do
					table.insert(out, { name = person.name, title = person.title, home = made.title })
				end
			end
			return out
		end

		local function playbooks(): { any }
			local out = {}
			for _, made in props.factories() do
				for _, flow in made.workflows do
					table.insert(out, { flow = flow, home = made.title, roles = made.roles })
				end
			end
			return out
		end

		local function count(of: string): number
			if of == "people" then
				return #people()
			elseif of == "playbooks" then
				return #playbooks()
			end
			return #lines(of)
		end

		local function side(): Node
			local list: { [any]: any } = { w_full = true, p = "$space.2", gap = 2 }
			table.insert(list, ui.div { pb = "$space.2", SearchField { value = find, name = zeron.s("brain.find"), placeholder = zeron.s("brain.find"), size = "sm", w_full = true } })
			local function entry(id: string, hot: boolean?)
				table.insert(list, parts.item {
					id = `factory-area-{id}`,
					label = zeron.s(`brain.{id}`),
					lead = boxed(id),
					hot = hot,
					on = function(): boolean
						return area:get() == id and find:get() == ""
					end,
					count = if id == "overview" then nil else function(): number
						return count(id)
					end,
					on_click = function()
						find:set("")
						area:set(id)
					end,
				})
			end
			entry("overview")
			table.insert(list, parts.item {
				id = "factory-go-chart",
				label = zeron.s("place.chart"),
				lead = boxed("chart"),
				on = function(): boolean
					return false
				end,
				on_click = props.on_chart,
				trail = ui.div { color = "$text.tertiary", Icon { name = "alt-arrow-right", size = 12 } },
			})
			table.insert(list, ui.div { h = 4 })
			table.insert(list, parts.group(zeron.s("brain.areas")))
			for _, id in AREAS do
				entry(id)
			end
			table.insert(list, ui.div { h = 4 })
			table.insert(list, parts.group(zeron.s("brain.upkeep")))
			entry("review", true)
			return ui.scroll { w_full = true, h_full = true, ui.column(list :: any) }
		end

		local function title(name: string, about: string): Node
			return ui.column {
				w_full = true,
				gap = 6,
				pb = "$space.2",
				ui.text { name, literal = true, text_size = 26, line_height = 34, weight = 600, letter_spacing = -0.6 },
				ui.text { about, literal = true, text_size = "$font.size.md", line_height = 20, wrap = true, color = "$text.secondary", max_w = 540 },
			}
		end

		local function note(shelf: string): (line: string) -> Node
			return function(line: string): Node
				local over = ui.use_state(false)
				return ui.row {
					w_full = true,
					py = 10,
					gap = "$space.3",
					items = "start",
					on_hover = function(on: boolean)
						over:set(on)
					end,
					ui.text { line, literal = true, text_size = "$font.size.md", line_height = 20, wrap = true, grow = 1, min_w = 0, selectable = true },
					ui.div {
						my = -3,
						opacity = function(): number
							return if over:get() then 1 else 0.25
						end,
						IconButton { icon = "close", label = zeron.s("memory.forget", { line = line }), tone = "quiet", size = "sm", on_click = function()
							props.on_brain("forget", line, shelf)
						end },
					},
				}
			end
		end

		local function ruled(list: () -> { any }, build: (it: any) -> Node, key: (it: any) -> string): Node
			return ui.each(ui.computed(list), function(it: any): Node
				return ui.column { w_full = true, build(it), look.rule() }
			end, {
				key = key,
				w_full = true,
				animate = motion.layout({ duration = 240, ease = "out(3)" }),
				enter = motion.transition({ opacity = { 0, 1 }, y = { -6, 0 }, duration = 240, ease = "out(3)" }),
				exit = motion.transition({ opacity = 0, duration = 120 }),
			} :: any)
		end

		local function same(line: string): string
			return line
		end

		local function notes(shelf: string): Node
			local text = ui.use_state("")
			local function add()
				local said = parts.trim(text:peek())
				if said ~= "" then
					props.on_brain("remember", said, shelf)
					text:set("")
				end
			end
			return ui.column {
				w_full = true,
				gap = "$space.3",
				title(zeron.s(`brain.{shelf}`), zeron.s(`brain.{shelf}_about`)),
				ui.row {
					w_full = true,
					gap = "$space.2",
					items = "center",
					ui.div { grow = 1, min_w = 0, TextField { value = text, name = zeron.s("brain.add"), placeholder = zeron.s(`brain.{shelf}_hint`), w_full = true, on_key = function(e: any): boolean
						if e.key == "Enter" then
							add()
							return true
						end
						return false
					end } },
					parts.press { label = zeron.s("brain.add_short"), icon = "plus", size = "md", on_click = add },
				},
				ruled(function(): { any }
					return lines(shelf)
				end, note(shelf), same),
			}
		end

		local function review(): Node
			return ui.column {
				w_full = true,
				gap = "$space.3",
				title(zeron.s("brain.review"), zeron.s("brain.review_about")),
				ui.show(function(): boolean
					return #lines("review") == 0
				end, function(): Node
					return Text { zeron.t("brain.no_review"), style = "body", tone = "tertiary" }
				end),
				ruled(function(): { any }
					return lines("review")
				end, function(line: string): Node
					local shelf = ui.use_state("learnings" :: string?)
					local items = {}
					for _, id in NOTES do
						table.insert(items, { value = id, label = zeron.s(`brain.{id}`) })
					end
					return ui.column {
						w_full = true,
						py = "$space.3",
						gap = "$space.3",
						ui.text { line, literal = true, text_size = "$font.size.md", line_height = 20, weight = 500, wrap = true, w_full = true },
						ui.row {
							w_full = true,
							gap = "$space.2",
							items = "center",
							Dropdown { value = shelf, items = items, label = zeron.s("brain.where") },
							parts.press { label = zeron.s("brain.keep"), icon = "check", tone = "primary", on_click = function()
								props.on_brain("keep", line, shelf:peek() or "learnings")
							end },
							parts.press { label = zeron.s("brain.drop"), tone = "ghost", on_click = function()
								props.on_brain("forget", line, "review")
							end },
						},
					}
				end, same),
			}
		end

		local function everyone(): Node
			return ui.column {
				w_full = true,
				gap = "$space.3",
				title(zeron.s("brain.people"), zeron.s("brain.people_about")),
				ui.show(function(): boolean
					return #people() == 0
				end, function(): Node
					return ui.column { w_full = true, gap = "$space.3", Text { zeron.t("brain.no_people"), style = "body", tone = "tertiary", wrap = true }, ui.row { parts.press { label = zeron.s("place.chart"), on_click = props.on_chart } } }
				end),
				ruled(people, function(it: any): Node
					return ui.row { w_full = true, py = 10, gap = "$space.3", items = "center", faces.Person { name = it.name, size = 32 }, ui.column { grow = 1, min_w = 0, Text { it.name, style = "body", weight = 600 }, Text { it.title, style = "caption", tone = "secondary" } }, Text { it.home, style = "caption", tone = "tertiary" } }
				end, function(it: any): string
					return `{it.home}/{it.name}`
				end),
			}
		end

		local function flows(): Node
			return ui.column {
				w_full = true,
				gap = "$space.3",
				title(zeron.s("brain.playbooks"), zeron.s("brain.playbooks_about")),
				ruled(playbooks, function(it: any): Node
					local steps: { [any]: any } = { w_full = true, gap = 6, flex_wrap = true, items = "center" }
					for i, step in it.flow.steps do
						if i > 1 then
							table.insert(steps, ui.div { color = "$text.tertiary", Icon { name = "alt-arrow-right", size = 10 } })
						end
						table.insert(steps, ui.row {
							h = 26,
							pl = 5,
							pr = 9,
							gap = 6,
							items = "center",
							rounded = 8,
							bg = "$hover",
							if step.by[1] and step.by[1] ~= "person" then faces.Face { id = step.by[1], size = 18, bare = true } else faces.Person { name = props.person, size = 17 },
							ui.text { step.title, literal = true, text_size = "$font.size.sm" },
						})
					end
					return ui.column {
						w_full = true,
						py = "$space.3",
						gap = "$space.2",
						ui.row { w_full = true, gap = "$space.2", items = "baseline", Text { it.flow.name, style = "body", weight = 600 }, Text { it.home, style = "caption", tone = "tertiary" } },
						Text { it.flow.does, style = "caption", tone = "secondary", wrap = true },
						ui.row(steps :: any),
					}
				end, function(it: any): string
					return `{it.home}/{it.flow.id}`
				end),
			}
		end

		local function overview(): Node
			local function total(): number
				local n = 0
				for _, id in AREAS do
					n += count(id)
				end
				return n
			end
			local rows: { [any]: any } = { w_full = true }
			for _, id in AREAS do
				table.insert(rows, ui.button(look.plain {
					label = zeron.s(`brain.{id}`),
					w_full = true,
					mx = -10,
					px = 10,
					py = 11,
					gap = "$space.3",
					items = "center",
					justify = "start",
					rounded = 10,
					hover = { bg = "$hover" },
					on_click = function()
						area:set(id)
					end,
					parts.tile(mark(id, 15), 30),
					ui.column {
						grow = 1,
						min_w = 0,
						items = "start",
						Text { zeron.s(`brain.{id}`), style = "body", weight = 600 },
						Text { function(): string
							local first = lines(id)[1]
							return first or zeron.s(`brain.{id}_about`)
						end, style = "caption", tone = "secondary", truncate = true, w_full = true },
					},
					Text { function(): string
						return tostring(count(id))
					end, style = "body", tone = "tertiary", shrink = 0 },
				}))
			end
			return ui.column {
				w_full = true,
				gap = "$space.4",
				ui.row {
					w_full = true,
					items = "start",
					gap = "$space.3",
					ui.div { grow = 1, min_w = 0, title(zeron.s("brain.title"), zeron.s("brain.about")) },
					parts.press { label = zeron.s("brain.add"), icon = "plus", on_click = function()
						area:set("learnings")
					end },
				},
				Text { function(): string
					return zeron.s("brain.total", { n = total() })
				end, style = "caption", tone = "tertiary" },
				ui.show(function(): boolean
					return #lines("review") > 0
				end, function(): Node
					return ui.row {
						id = "factory-review",
						w_full = true,
						p = "$space.3",
						gap = "$space.3",
						items = "center",
						rounded = 14,
						border = 1,
						border_color = "$zeron.tone.warning.edge",
						bg = "$zeron.tone.warning.wash",
						look.dot("$warning"),
						ui.column { grow = 1, min_w = 0, ui.text { function(): string
							return zeron.s("brain.to_review", { n = #lines("review") })
						end, literal = true, text_size = "$font.size.md", weight = 600, color = "$warning" }, Text { function(): string
							return lines("review")[1] or ""
						end, style = "caption", tone = "secondary", truncate = true, w_full = true } },
						parts.press { label = zeron.s("brain.look"), on_click = function()
							area:set("review")
						end },
					}
				end),
				ui.column { w_full = true, gap = "$space.1", Text { zeron.s("brain.knows"), style = "body", weight = 600 }, ui.column(rows :: any) },
			}
		end

		local function results(): Node
			return ui.column {
				w_full = true,
				gap = "$space.3",
				ruled(function(): { any }
					local out, wanted = {}, string.lower(find:get())
					local function test(of: string, line: string)
						if string.find(string.lower(line), wanted, 1, true) then
							table.insert(out, { area = of, line = line })
						end
					end
					for _, id in NOTES do
						for _, line in lines(id) do
							test(id, line)
						end
					end
					for _, it in people() do
						test("people", `{it.name}, {it.title}`)
					end
					for _, it in playbooks() do
						test("playbooks", `{it.flow.name}: {it.flow.does}`)
					end
					return out
				end, function(it: any): Node
					return ui.button(look.plain { label = it.line, w_full = true, py = 10, gap = "$space.3", items = "start", justify = "start", on_click = function()
						find:set("")
						area:set(it.area)
					end, parts.tile(mark(it.area, 14)), ui.column { grow = 1, min_w = 0, items = "start", ui.text { it.line, literal = true, text_size = "$font.size.md", line_height = 20, wrap = true, w_full = true }, Text { zeron.s(`brain.{it.area}`), style = "caption", tone = "tertiary" } } })
				end, function(it: any): string
					return `{it.area}/{it.line}`
				end),
			}
		end

		local BUILD: { [string]: () -> Node } = { overview = overview, people = everyone, playbooks = flows, review = review, found = results }

		return ui.row {
			id = "factory-brain",
			w_full = true,
			h_full = true,
			ui.div { w = function(): number
				return if props.tight() then 176 else LIST
			end, h_full = true, shrink = 0, side() },
			ui.div { w = 1, h_full = true, shrink = 0, bg = "$border.subtle" },
			ui.presence(function(): string
				return if string.match(find:get(), "%S") then "found" else area:get()
			end, function(now: string): Node
				return ui.scroll {
					w_full = true,
					h_full = true,
					ui.column { w_full = true, items = "center", ui.div { w_full = true, max_w = COLUMN, px = "$space.5", py = 34, if IS_NOTES[now] then notes(now) else BUILD[now]() } },
				}
			end, { grow = 1, min_w = 0, h_full = true, mode = "wait", enter = { opacity = { 0, 1 }, duration = 160 }, exit = { opacity = 0, duration = 60 } }),
		}
	end)
end
