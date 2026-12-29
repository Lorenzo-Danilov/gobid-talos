--!strict

local Icon = require("@ds/icon")
local Text = require("@ds/text")
local motion = require("@ds/motion")
local code = require("./code")
local faces = require("./faces")
local look = require("./look")

local H = 180
local SHOWN = 10
local PAPER, BAR, EDGE = "#16171af2", "#232427", "#ffffff1c"
local INK, SOFT, GOOD, BAD = "#e6e6ea", "#9b9ba3", "#8fcf9f", "#ef8b7a"

return function(zeron: any, Runner: any): any
	local M = {}

	local function said(line: any): string
		if line.kind == "say" then
			return line.text
		end
		return zeron.s(`live.{line.kind}`, { what = line.text })
	end

	local function known(id: string): { lines: { any }, screen: any }?
		local row = Runner.rows:get()[id]
		return if row and row.chat then Runner.live:get()[row.chat] else nil
	end

	function M.now(id: string): string?
		local live = known(id)
		return if live and #live.lines > 0 then said(live.lines[#live.lines]) else nil
	end

	local function screen(id: string): any
		local live = known(id)
		if live and live.screen and #live.screen.lines > 0 then
			return live.screen
		end
		local lines = {}
		for _, line in if live then live.lines else {} do
			table.insert(lines, said(line))
		end
		if live and live.screen then
			return { kind = live.screen.kind, title = live.screen.title, from = 1, lines = {} }
		end
		return { kind = "log", title = zeron.s("screens.log"), from = 1, lines = if #lines > 0 then lines else { zeron.s("live.begin") } }
	end

	local function mono(text: any, ink: string): Node
		return ui.text { text, literal = true, font = "$font.mono", text_size = 9.5, line_height = 13.5, color = ink, truncate = true, grow = 1, min_w = 0 }
	end

	local function tone(line: string): string
		local low = string.lower(line)
		if string.find(low, "fail", 1, true) or string.find(low, "error", 1, true) or string.find(line, "✗", 1, true) then
			return BAD
		end
		return if string.find(line, "✓", 1, true) or string.find(low, "pass", 1, true) then GOOD else INK
	end

	local function web(line: string, first: boolean): Node
		local left, right = string.match(line, "^(.-)%s%s+(.+)$")
		local function words(text: string, ink: string): Node
			return ui.text { text, literal = true, text_size = if first then 12 else 10, line_height = if first then 18 else 15, weight = if first then 600 else 400, color = ink, truncate = true, min_w = 0 }
		end
		return ui.row {
			w_full = true,
			gap = "$space.2",
			px = 4,
			py = 1,
			items = "center",
			justify = "between",
			words(if line == "" then " " else left or line, INK),
			if right then words(right, SOFT) else nil,
		}
	end

	local function rows_of(shown: any): Node
		local list: { [any]: any } = { w_full = true, grow = 1, min_h = 0, px = "$space.2", py = 6, overflow = "hidden", justify = if shown.kind == "log" then "end" else "start" }
		if shown.kind == "run" then
			table.insert(list, mono(`$ {shown.title}`, SOFT))
		end
		local skip = math.max(0, #shown.lines - (if shown.kind == "run" then SHOWN - 1 else SHOWN))
		for i, line in shown.lines do
			if i <= skip then
				continue
			end
			if shown.kind == "code" then
				table.insert(list, ui.row {
					w_full = true,
					gap = "$space.2",
					h = 13.5,
					items = "center",
					ui.text { tostring(shown.from + i - 1), literal = true, font = "$font.mono", text_size = 9, color = "#6d6e76", w = 16, shrink = 0, align = "right" },
					ui.rich { font = "$font.mono", text_size = 9.5, line_height = 13.5, wrap = false, grow = 1, min_w = 0, overflow = "hidden", table.unpack(code.spans(if line == "" then " " else line)) },
				})
			elseif shown.kind == "web" then
				table.insert(list, web(line, i == 1))
			else
				table.insert(list, mono(line, if shown.kind == "run" then tone(line) elseif i == #shown.lines then INK else SOFT))
			end
		end
		return ui.column(list :: any)
	end

	local function light(ink: string): Node
		return ui.div { w = 6, h = 6, shrink = 0, rounded = "$radius.full", bg = ink }
	end

	local function bar(shown: any): Node
		local title = if shown.kind == "run" then zeron.s("screens.terminal") else shown.title
		return ui.row {
			w_full = true,
			h = 20,
			shrink = 0,
			px = "$space.2",
			gap = 4,
			items = "center",
			bg = BAR,
			light("#ff5f57"),
			light("#febc2e"),
			light("#28c840"),
			ui.row {
				grow = 1,
				min_w = 0,
				px = "$space.2",
				gap = 4,
				items = "center",
				justify = "center",
				color = SOFT,
				if shown.kind == "web" then Icon { name = "global", size = 9 } else nil,
				ui.text { title, literal = true, text_size = 9.5, truncate = true, min_w = 0 },
			},
			ui.div { w = if shown.kind == "web" then 0 else 26, shrink = 0 },
		}
	end

	local function pointer(role: string, name: string): Node
		local ink = faces.ink(role)
		local still = motion.reduced_now()
		return ui.row {
			absolute = true,
			right = 26,
			bottom = 16,
			gap = 2,
			items = "start",
			pointer_events = "none",
			x = if still then 0 else ui.loop { from = 0, to = -34, duration = 2400, fps = 30 },
			y = if still then 0 else ui.loop { from = 0, to = -22, duration = 1700, fps = 30 },
			color = ink,
			ui.svg { code = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M1 1l10 4-4.4 1.6L5 11z" fill="{ink}" stroke="#0b0b0c" stroke-width=".8" stroke-linejoin="round"/></svg>`, w = 13, h = 13, aria_hidden = true },
			ui.div { mt = 8, px = 6, py = 3, rounded = 4, bg = ink, ui.text { name, literal = true, text_size = 9.5, weight = 600, color = "#111216" } },
		}
	end

	local function key(id: string): string
		local shown = screen(id)
		return `{shown.kind}|{shown.title}|{shown.from}|{table.concat(shown.lines, "\n")}`
	end

	function M.Screen(props: { id: string, role: string, name: string, title: string }): Node
		return ui.button(look.plain {
			class = "factory-screen",
			label = `{props.name}: {props.title}`,
			w_full = true,
			direction = "column",
			items = "start",
			gap = "$space.2",
			on_click = function()
				Runner.open_chat(props.id)
			end,
			ui.div {
				relative = true,
				w_full = true,
				h = H,
				rounded = 10,
				overflow = "hidden",
				bg_image = "art/hills.jpg",
				bg_fit = "cover",
				border = 1,
				border_color = "$border.strong",
				hover = { border_color = "$text.tertiary" },
				ui.column {
					absolute = true,
					left = 9,
					right = 9,
					top = 9,
					bottom = 9,
					rounded = 7,
					bg = PAPER,
					border = 1,
					border_color = EDGE,
					overflow = "hidden",
					ui.presence(function(): string
						return key(props.id)
					end, function(): Node
						local shown = screen(props.id)
						return ui.column { w_full = true, h_full = true, bar(shown), rows_of(shown) }
					end, { w_full = true, h_full = true, mode = "wait", enter = { opacity = { 0.5, 1 }, duration = 120 }, exit = { opacity = 0.5, duration = 1 } }),
				},
				ui.show(function(): boolean
					return screen(props.id).kind == "web"
				end, function(): Node
					return pointer(props.role, props.name)
				end),
			},
			ui.row {
				w_full = true,
				gap = "$space.2",
				items = "center",
				faces.Face { id = props.role, size = 20, mood = function(): string
					return "working"
				end },
				Text { props.name, style = "caption", weight = 600, shrink = 0 },
				Text { props.title, style = "caption", tone = "secondary", grow = 1, min_w = 0, truncate = true },
			},
		})
	end

	return M
end
