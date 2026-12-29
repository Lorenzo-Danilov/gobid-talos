--!strict

local Icon = require("@ds/icon")
local Text = require("@ds/text")
local markdown = require("@ds/markdown")
local motion = require("@ds/motion")
local faces = require("./faces")
local look = require("./look")

local COLUMN = 680
local LINE, MOST = 20, 7

return function(zeron: any, Crew: any): any
	local function bubble(it: any, on_steps: () -> ()): Node
		if it.from == "steps" then
			local steps = zeron.s("chat.steps", { n = it.n })
			return ui.button(look.plain {
				label = steps,
				gap = 4,
				py = 2,
				items = "center",
				color = "$text.tertiary",
				hover = { color = "$text.primary" },
				on_click = on_steps,
				ui.text { steps, literal = true, text_size = "$font.size.sm" },
				Icon { name = "alt-arrow-right", size = 11 },
			})
		elseif it.from == "person" then
			return ui.row {
				w_full = true,
				justify = "end",
				ui.div { max_w = "78%", px = 14, py = 9, rounded = 16, bg = "$pressed", ui.text { it.text, literal = true, wrap = true, text_size = "$font.size.md", line_height = 20, selectable = true } },
			}
		end
		return ui.row { w_full = true, ui.div { max_w = "92%", px = 14, py = 10, rounded = 16, bg = "$hover", markdown { text = it.text, small = true } } }
	end

	local function doing(line: any): string
		if not line then
			return zeron.s("chat.begins")
		end
		return if line.kind == "say" then line.text else zeron.s(`live.{line.kind}`, { what = line.text })
	end

	return ui.component(function(props: { who: any, name: string, does: string, home: string }): Node
		local key = Crew.key(props.who)
		local text = ui.use_state("")
		local measure = ui.ref()
		local said = ui.computed(function(): { any }
			local out = {}
			for i, it in Crew.said(key) do
				table.insert(out, { key = `{i}/{it.from}`, from = it.from, text = it.text, n = it.n })
			end
			return out
		end)
		local function status(): string
			return Crew.status(key)
		end
		local function open_chat()
			local talk = Crew.talks:peek()[key]
			if talk and talk.chat ~= "" then
				zeron.open({ session = talk.chat })
			end
		end
		local function send()
			if status() == "busy" or not string.match(text:peek(), "%S") then
				return
			end
			Crew.send(props.who, text:peek())
			text:set("")
		end

		local function hero(): Node
			return ui.column {
				w_full = true,
				py = 34,
				gap = "$space.2",
				items = "center",
				faces.Face { id = if props.who.role == "" then "talos" else props.who.role, size = 76, bare = true },
				ui.text { props.name, literal = true, text_size = 22, line_height = 30, weight = 600 },
				ui.text { props.does, literal = true, text_size = "$font.size.md", line_height = 20, color = "$text.secondary", wrap = true, align = "center", max_w = 380 },
				Text { props.home, style = "caption", tone = "tertiary" },
			}
		end

		return ui.column {
			w_full = true,
			grow = 1,
			min_h = 0,
			ui.scroll {
				w_full = true,
				grow = 1,
				min_h = 0,
				follow = true,
				ui.column {
					w_full = true,
					items = "center",
					ui.column {
						w_full = true,
						max_w = COLUMN,
						px = "$space.5",
						pb = "$space.4",
						gap = "$space.3",
						hero(),
						ui.each(said, function(it: any): Node
							return bubble(it, open_chat)
						end, {
							key = function(it: any): string
								return it.key
							end,
							w_full = true,
							gap = "$space.3",
							enter = motion.transition({ opacity = { 0, 1 }, y = { 8, 0 }, duration = 220, ease = "out(3)" }),
						} :: any),
						ui.presence(status, function(now: string): Node
							if now == "busy" then
								return ui.row {
									w_full = true,
									gap = "$space.2",
									items = "center",
									faces.Face { id = if props.who.role == "" then "talos" else props.who.role, size = 22, bare = true, mood = function(): string
										return "working"
									end },
									Text { function(): string
										return doing(Crew.line(key))
									end, style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
								}
							elseif now == "asks" then
								return ui.button(look.plain {
									label = zeron.s("wait.in_chat"),
									h = 32,
									px = "$space.3",
									gap = "$space.2",
									items = "center",
									rounded = 9,
									border = 1,
									border_color = "$zeron.tone.warning.edge",
									bg = "$zeron.tone.warning.wash",
									color = "$warning",
									on_click = open_chat,
									look.dot("$warning"),
									ui.text { zeron.s("wait.in_chat"), literal = true, text_size = "$font.size.md", weight = 500 },
								})
							end
							return ui.div { h = 1 }
						end, { w_full = true }),
					},
				},
			},
			ui.column {
				w_full = true,
				shrink = 0,
				items = "center",
				px = "$space.5",
				pb = "$space.4",
				ui.row {
					w_full = true,
					max_w = COLUMN - 40,
					pl = 16,
					pr = 7,
					py = 7,
					gap = "$space.2",
					items = "end",
					rounded = 22,
					border = 1,
					border_color = "$border.strong",
					bg = "$surface.base",
					relative = true,
					ui.text {
						ref = measure,
						absolute = true,
						left = 16,
						right = 46,
						top = 0,
						opacity = 0,
						pointer_events = "none",
						aria_hidden = true,
						literal = true,
						wrap = true,
						text_size = "$font.size.md",
						line_height = LINE,
						function(): string
							return text:get() .. "\u{200B}"
						end,
					},
					ui.textarea {
						value = text,
						label = zeron.s("chat.message", { name = props.name }),
						placeholder = zeron.s("chat.message", { name = props.name }),
						wrap = true,
						grow = 1,
						basis = 0,
						min_w = 0,
						h = function(): number
							return math.clamp(measure.height or LINE, LINE, LINE * MOST) + 10
						end,
						py = 5,
						px = 0,
						border = 0,
						bg = "#00000000",
						text_size = "$font.size.md",
						line_height = LINE,
						on_key = function(e: any): boolean
							if e.key == "Enter" and not e.shift then
								send()
								return true
							end
							return false
						end,
					},
					ui.button(look.plain {
						id = "factory-send",
						label = zeron.s("chat.send"),
						w = 30,
						h = 30,
						shrink = 0,
						items = "center",
						justify = "center",
						rounded = "$radius.full",
						bg = "$text.primary",
						color = "$background",
						hover = { bg = "$text.secondary" },
						opacity = function(): number
							return if string.match(text:get(), "%S") and status() ~= "busy" then 1 else 0.35
						end,
						on_click = send,
						Icon { name = "arrow-up", size = 15 },
					}),
				},
			},
		}
	end)
end
