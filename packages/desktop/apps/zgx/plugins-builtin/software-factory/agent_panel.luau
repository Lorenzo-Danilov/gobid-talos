--!strict

local Dropdown = require("@ds/dropdown")
local Icon = require("@ds/icon")
local IconButton = require("@ds/icon_button").IconButton
local Switch = require("@ds/switch")
local Text = require("@ds/text")
local TextField = require("@ds/text_field")
local locale = require("@ds/locale")
local markdown = require("@ds/markdown")
local look = require("./look")
local parts = require("./parts")

local EVERY = { "day", "weekdays", "week" }

return function(zeron: any, kit: any): any
	local Runner, Shelf, Plans = kit.Runner, kit.Shelf, kit.Plans

	local function fact(title: string, body: Node): Node
		return ui.column { w_full = true, gap = 5, py = "$space.3", Text { title, style = "caption", tone = "tertiary" }, body }
	end

	local function plain(text: any): Node
		return ui.text { text, literal = true, text_size = "$font.size.md", line_height = 20, wrap = true, w_full = true }
	end

	local function card(props: any): Node
		local role = props.role
		local list: { [any]: any } = { w_full = true }
		local function add(title: string, body: Node)
			if #list > 0 then
				table.insert(list, look.rule())
			end
			table.insert(list, fact(title, body))
		end
		add(zeron.s("agent.now"), plain(function(): string
			local now = props.task()
			return if now then now.title else zeron.s("team.free")
		end))
		if role then
			add(zeron.s("agent.does"), plain(role.does))
			if role.never ~= "" then
				add(zeron.s("agent.never"), plain(role.never))
			end
			if role.guide ~= "" then
				add(zeron.s("agent.guide"), markdown { text = role.guide, small = true })
			end
			add(zeron.s("agent.engine"), plain(if role.harness then look.maker(role.harness) else "Talos"))
			add(zeron.s("agent.files"), plain(zeron.s(if role.edits then "agent.edits" else "agent.reads")))
			table.insert(list, ui.row { pt = "$space.3", parts.press { label = zeron.s("agent.let_go"), icon = "archive-minimalistic", on_click = props.on_let_go } })
		else
			add(zeron.s("agent.does"), plain(zeron.s("agent.talos_does")))
			add(zeron.s("agent.engine"), plain("Talos"))
		end
		return ui.column(list :: any)
	end

	local function files(props: any): Node
		local list = ui.computed(function(): { any }
			return Shelf.of(props.who.project, props.who.role)
		end)
		return ui.column {
			w_full = true,
			ui.show(function(): boolean
				return #list:get() == 0
			end, function(): Node
				return Text { zeron.t("agent.no_files"), style = "caption", tone = "tertiary", wrap = true }
			end),
			ui.each(list, function(file: any): Node
				local name = string.match(file.path, "[^/\\]+$") or file.path
				return ui.button(look.plain {
					label = name,
					w_full = true,
					mx = -6,
					px = 6,
					py = 7,
					gap = "$space.3",
					rounded = 9,
					items = "center",
					justify = "start",
					hover = { bg = "$hover" },
					on_click = function()
						props.on_file(file)
					end,
					parts.tile("document"),
					ui.column { grow = 1, min_w = 0, items = "start", Text { name, style = "body", weight = 500, truncate = true, w_full = true }, Text { if file.title ~= "" then file.title else zeron.s("files.from_chat"), style = "caption", tone = "secondary", truncate = true, w_full = true } },
					Text { locale.ago_short(os.time() - file.at), style = "caption", tone = "tertiary", shrink = 0 },
				})
			end, {
				key = function(file: any): string
					return file.key
				end,
				w_full = true,
			} :: any),
		}
	end

	local function plans(props: any): Node
		local text = ui.use_state("")
		local every = ui.use_state("weekdays" :: string?)
		local day = ui.use_state("2" :: string?)
		local hour = ui.use_state("9:0" :: string?)
		local list = ui.computed(function(): { any }
			return Plans.of(props.who.project, props.who.factory, props.who.role)
		end)
		local hours, days, rhythms = {}, {}, {}
		for h = 6, 22 do
			for _, m in { 0, 30 } do
				table.insert(hours, { value = `{h}:{m}`, label = Plans.clock(h, m) })
			end
		end
		for _, d in { 2, 3, 4, 5, 6, 7, 1 } do
			table.insert(days, { value = tostring(d), label = Plans.weekday(d) })
		end
		for _, one in EVERY do
			table.insert(rhythms, { value = one, label = zeron.s(`plan.{one}`) })
		end
		local function add()
			local said = parts.trim(text:peek())
			if said == "" then
				return
			end
			local h, m = string.match(hour:peek() or "9:0", "^(%d+):(%d+)$")
			Plans.add({ project = props.who.project, factory = props.who.factory, role = props.who.role, text = said, every = every:peek() or "day", day = tonumber(day:peek()) or 2, hour = tonumber(h) or 9, minute = tonumber(m) or 0 })
			text:set("")
		end
		return ui.column {
			w_full = true,
			gap = "$space.3",
			Text { zeron.t("plan.about"), style = "caption", tone = "tertiary", wrap = true },
			ui.each(list, function(plan: any): Node
				local on = ui.use_state(plan.runs == 1)
				return ui.row {
					w_full = true,
					gap = "$space.2",
					items = "center",
					ui.column { grow = 1, min_w = 0, ui.text { plan.text, literal = true, text_size = "$font.size.md", line_height = 18, weight = 500, wrap = true, lines = 2, w_full = true }, Text { Plans.when(plan), style = "caption", tone = "secondary", truncate = true, w_full = true } },
					IconButton { icon = "close", label = zeron.s("plan.remove", { what = plan.text }), tone = "quiet", size = "sm", on_click = function()
						Plans.remove(plan.id)
					end },
					Switch { value = on, label = plan.text, on_change = function(now: boolean)
						Plans.turn(plan.id, now)
					end },
				}
			end, {
				key = function(plan: any): string
					return plan.id
				end,
				w_full = true,
				gap = "$space.3",
			} :: any),
			look.rule(),
			TextField { value = text, name = zeron.s("plan.what"), placeholder = zeron.s("plan.hint"), w_full = true, on_key = function(e: any): boolean
				if e.key == "Enter" then
					add()
					return true
				end
				return false
			end },
			ui.row {
				w_full = true,
				gap = "$space.2",
				flex_wrap = true,
				Dropdown { value = every, items = rhythms, label = zeron.s("plan.often") },
				ui.show(function(): boolean
					return every:get() == "week"
				end, function(): Node
					return Dropdown { value = day, items = days, label = zeron.s("plan.weekday") }
				end),
				Dropdown { value = hour, items = hours, label = zeron.s("plan.time"), icon = "clock-circle" },
			},
			ui.row { parts.press { label = zeron.s("plan.add"), icon = "plus", on_click = add, disabled = function(): boolean
				return string.match(text:get(), "%S") == nil
			end } },
		}
	end

	local function memory(props: any): Node
		local text = ui.use_state("")
		local lines = ui.computed(function(): { string }
			return Runner.brain:get().learnings or {}
		end)
		return ui.column {
			w_full = true,
			gap = "$space.2",
			Text { zeron.t("agent.memory"), style = "caption", tone = "tertiary", wrap = true },
			ui.each(lines, function(line: string): Node
				return ui.row { w_full = true, gap = "$space.2", items = "start", ui.div { pt = 3, color = "$text.tertiary", Icon { name = "check", size = 12 } }, plain(line) }
			end, {
				key = function(line: string): string
					return line
				end,
				w_full = true,
				gap = "$space.2",
			} :: any),
			TextField { value = text, name = zeron.s("memory.add"), placeholder = zeron.s("memory.hint"), w_full = true, on_key = function(e: any): boolean
				if e.key == "Enter" then
					local said = parts.trim(text:peek())
					if said ~= "" then
						props.on_brain("remember", said, "learnings")
						text:set("")
					end
					return true
				end
				return false
			end },
		}
	end

	local MADE = { card = ui.component(card), files = ui.component(files), plans = ui.component(plans), memory = ui.component(memory) } :: { [string]: any }
	local TABS = { { "card", "bot" }, { "files", "folder" }, { "plans", "calendar" }, { "memory", "lightbulb-minimalistic" } }

	local M = {}

	function M.Rail(open: State<string>): Node
		local list: { [any]: any } = { w = 44, h_full = true, shrink = 0, py = 10, gap = 4, items = "center" }
		for _, tab in TABS do
			table.insert(list, ui.button(look.plain {
				id = `factory-panel-{tab[1]}`,
				label = zeron.s(`agent.tab_{tab[1]}`),
				tooltip = zeron.s(`agent.tab_{tab[1]}`),
				w = 32,
				h = 32,
				rounded = 9,
				items = "center",
				justify = "center",
				bg = function(): string
					return if open:get() == tab[1] then "$pressed" else "#00000000"
				end,
				color = function(): string
					return if open:get() == tab[1] then "$text.primary" else "$text.secondary"
				end,
				hover = { bg = "$hover" },
				on_click = function()
					open:set(if open:peek() == tab[1] then "" else tab[1])
				end,
				Icon { name = tab[2] :: any, size = 16 },
			}))
		end
		return ui.column(list :: any)
	end

	function M.Body(which: string, props: any): Node
		return ui.column {
			w_full = true,
			h_full = true,
			ui.row {
				w_full = true,
				h = 54,
				shrink = 0,
				px = "$space.4",
				items = "center",
				ui.text { zeron.s(`agent.tab_{which}`), literal = true, text_size = 14, weight = 600, grow = 1, min_w = 0, truncate = true },
				IconButton { icon = "close", label = zeron.s("task.close"), tone = "quiet", size = "sm", on_click = props.on_close },
			},
			ui.scroll { w_full = true, grow = 1, min_h = 0, ui.div { w_full = true, px = "$space.4", pb = "$space.4", MADE[which](props) } },
		}
	end

	return M
end
