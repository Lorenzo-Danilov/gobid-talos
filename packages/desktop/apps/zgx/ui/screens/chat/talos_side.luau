local ds = require("@ds")
local locale = require("@ds/locale")
local control = require("@ds/control")
local TalosLimits = require("@app/screens/chat/talos_limits")

export type Part = { key: string, tokens: number }
export type Compaction = { enabled: boolean, requested: number, at: number? }
export type Context = {
	tokens: number,
	window: number?,
	percent: number?,
	archived: number?,
	parts: { Part }?,
	compaction: Compaction?,
}
export type Server = { name: string, state: string }
export type Task = { id: string, title: string, status: string }
export type Group = { title: string, tasks: { Task } }
export type LiveSide = {
	tab: string,
	title: string,
	location: string,
	project: string,
	permissions: string?,
	model: string,
	effort: string?,
	running: boolean,
	activity: string,
	waiting: boolean,
	panel_open: boolean,
	cost: number,
	context: Context?,
	mcp: { Server },
	groups: { Group },
	limits: { TalosLimits.Limit }?,
}
export type Props = {
	side: () -> LiveSide?,
	on_compaction: (() -> ())?,
	on_mcp: (() -> ())?,
	on_model: (() -> ())?,
	on_limit: ((kind: TalosLimits.Kind, value: number?) -> ())?,
}

type Segment = { key: string, share: number, ink: string }
type Split = { parts: { Part }, window: number, buffer: number, free: number }
type Action = { run: () -> (), label: any, toggle_label: () -> string }
type Heading = {
	id: string,
	title: any,
	count: () -> string,
	summary: () -> string,
	open: () -> boolean,
	collapsible: () -> boolean,
	toggle: () -> (),
	action: Action?,
}

local WIDTH = 280
local BAR = 6
local MARK = 14
local DOT = 8
local CHEVRON = 12
local COLUMN = 44
local PATH_CHARS = 34
local MCP_VISIBLE = 4
local COLLAPSIBLE_OVER = 2

local TRACK = "$zeron.switch.track"
local EDGE = "$border.strong"
local ARCHIVED_INK = "$zeron.visual.series.violet"
local PART_INK: { [string]: string } = {
	system = "$text.tertiary",
	tools = "$zeron.visual.series.amber",
	mcp = "$zeron.visual.series.teal",
	messages = "$zeron.visual.series.sky",
}
local SERVER_INK: { [string]: string } = {
	connected = "$success",
	failed = "$danger",
	auth = "$warning",
	pending = "$warning",
	disabled = TRACK,
}
local TASK_INK: { [string]: string } = {
	pending = "$text.secondary",
	running = "$text.primary",
	completed = "$text.tertiary",
	failed = "$danger",
	suspended = "$warning",
}
local PERMISSION_INK: { [string]: string } = {
	normal = "$text.tertiary",
	acceptEdits = "$text.tertiary",
	plan = "$text.tertiary",
	dontAsk = "$text.tertiary",
	bypassPermissions = "$danger",
	auto = "$warning",
}

local OPEN = ui.state("talos_side_open", {} :: { [string]: boolean })

local function is_open(section: string, by_default: boolean): boolean
	local chosen = OPEN:get()[section]
	return if chosen == nil then by_default else chosen
end

local function flip(section: string, by_default: boolean)
	OPEN:set_key(section, not is_open(section, by_default))
end

local function positive(value: any): number
	return if type(value) == "number" and value > 0 then value else 0
end

local function short(n: number): string
	if n >= 1_000_000 then
		return `{math.floor(n / 100_000 + 0.5) / 10}M`
	elseif n >= 1_000 then
		return `{math.floor(n / 100 + 0.5) / 10}k`
	end
	return `{math.max(0, math.floor(n + 0.5))}`
end

local function level(percent: number, calm: string): string
	return if percent >= 90 then "$danger" elseif percent >= 70 then "$warning" else calm
end

local function share_of(tokens: number, window: number): string
	return if window > 0 then string.format("%.1f%%", tokens / window * 100) else "—"
end

local function used_parts(c: Context): { Part }
	local out: { Part } = {}
	for _, part in c.parts or {} do
		if positive(part.tokens) > 0 then
			table.insert(out, part)
		end
	end
	return out
end

local function split(c: Context): Split
	local window = positive(c.window)
	local parts = used_parts(c)
	local used = 0
	for _, part in parts do
		used += part.tokens
	end
	local at = window
	local compaction = c.compaction
	if compaction and compaction.enabled and type(compaction.at) == "number" then
		at = math.min(window, compaction.at)
	end
	local buffer = math.max(0, window - math.max(at, used))
	return { parts = parts, window = window, buffer = buffer, free = math.max(0, window - used - buffer) }
end

local function segments(c: Context?): { Segment }
	if not c then
		return {}
	end
	local s = split(c)
	if s.window > 0 and #s.parts > 0 then
		local out: { Segment } = {}
		for _, part in s.parts do
			table.insert(out, { key = part.key, share = part.tokens / s.window, ink = PART_INK[part.key] or PART_INK.system })
		end
		table.insert(out, { key = "free", share = s.free / s.window, ink = TRACK })
		if s.buffer > 0 then
			table.insert(out, { key = "buffer", share = s.buffer / s.window, ink = EDGE })
		end
		return out
	end
	local percent = c.percent
	if type(percent) == "number" then
		return { { key = "used", share = math.clamp(percent / 100, 0, 1), ink = level(percent, "$accent") } }
	end
	return {}
end

local function compaction_text(c: Compaction): string
	local at = c.at
	if not c.enabled or type(at) ~= "number" then
		return locale.s("chat.talos_side.compaction_off")
	end
	if positive(c.requested) > 0 then
		return short(at)
	end
	return locale.s("chat.talos_side.compaction_auto", { tokens = short(at) })
end

local function place(location: string, project: string): (string, string?)
	if location == "" then
		return project, nil
	end
	local folder, branch = string.match(location, "^(.+):([^:\\/][^:\\]*)$")
	if folder then
		return folder, branch
	end
	return location, nil
end

local function tail(path: string): string
	local length = utf8.len(path)
	if not length or length <= PATH_CHARS then
		return path
	end
	local from = utf8.offset(path, length - PATH_CHARS + 2) :: number
	local slash = string.find(path, "/", from, true)
	return "…" .. string.sub(path, slash or from)
end

local function field(side: () -> LiveSide?, name: string): string
	local now = side() :: any
	local value = if now then now[name] else nil
	return if type(value) == "string" then value else ""
end

local function small(props: { [any]: any }): Node
	local p = table.clone(props)
	p.literal = true
	p.text_size = "$font.size.xs"
	p.color = p.color or "$text.tertiary"
	return ui.text(p)
end

local function caption(text: any): Node
	return ui.text {
		text,
		literal = true,
		shrink = 0,
		text_size = "$font.size.sm",
		weight = "$font.weight.medium",
		color = "$text.primary",
	}
end

local function chevron(open: () -> boolean): () -> any
	return function(): any
		return if open() then "alt-arrow-down" else "alt-arrow-right"
	end
end

local function heading(h: Heading): Node
	local action = h.action
	local head: { [any]: any } = {
		id = `talos-side-{h.id}-head`,
		role = "button",
		focusable = true,
		cursor = "pointer",
		grow = 1,
		min_w = 0,
		h = "$zeron.menu.heading",
		px = "$space.1",
		gap = "$space.2",
		items = "center",
		rounded = "$radius.sm",
		hover = { bg = "$hover" },
		focus = control.ring,
	}
	local line: { [any]: any } = { w_full = true, gap = "$space.1", items = "center" }
	if action then
		local act = action :: Action
		head.label = act.label
		head.on_click = function()
			act.run()
		end
		table.insert(line, ui.show(h.collapsible, ds.IconButton {
			id = `talos-side-{h.id}-toggle`,
			icon = chevron(h.open),
			label = act.toggle_label,
			size = "sm",
			tone = "quiet",
			expanded = h.open,
			on_click = h.toggle,
		}))
	else
		head.expanded = h.open
		head.on_click = function()
			if h.collapsible() then
				h.toggle()
			end
		end
		table.insert(head, ui.show(h.collapsible, ui.row {
			shrink = 0,
			color = "$text.tertiary",
			ds.Icon { name = chevron(h.open), size = CHEVRON },
		}))
	end
	table.insert(head, caption(h.title))
	table.insert(head, small {
		function(): string
			return if h.open() then "" else h.summary()
		end,
		grow = 1,
		min_w = 0,
		truncate = true,
	})
	table.insert(head, ui.show(h.open, small { h.count, shrink = 0, tabular = true }))
	table.insert(line, ui.row(head))
	return ui.row(line)
end

local function amount(id: string, label: any, value: () -> string, ink: string): Node
	return ui.row {
		id = id,
		w_full = true,
		px = "$space.1",
		gap = "$space.2",
		items = "center",
		small { label, grow = 1, min_w = 0, truncate = true },
		small { value, shrink = 0, tabular = true, color = ink },
	}
end

local function legend(key: string, label: any, tokens: () -> number, share: () -> string, swatch: string?): Node
	return ui.row {
		id = `talos-side-legend-{key}`,
		w_full = true,
		px = "$space.1",
		gap = "$space.2",
		items = "center",
		ui.div {
			w = DOT,
			h = DOT,
			shrink = 0,
			rounded = ui.raw(2, "a context swatch's corner"),
			bg = swatch,
			border = if swatch then 0 else 1,
			border_color = EDGE,
		},
		small { label, grow = 1, min_w = 0, truncate = true, color = "$text.secondary" },
		small {
			function(): string
				return short(tokens())
			end,
			w = COLUMN,
			shrink = 0,
			align = "right",
			tabular = true,
		},
		small { share, w = COLUMN, shrink = 0, align = "right", tabular = true },
	}
end

local function context_bar(context: () -> Context?): Node
	local list = ui.computed(function(): { Segment }
		return segments(context())
	end)
	return ui.show(function(): boolean
		return #list:get() > 0
	end, ui.row {
		w_full = true,
		px = "$space.1",
		ui.row {
			id = "talos-side-bar",
			grow = 1,
			min_w = 0,
			h = BAR,
			overflow = "hidden",
			rounded = "$radius.full",
			bg = TRACK,
			label = ui.t("chat.talos_side.bar"),
			ui.each(list, function(_s: Segment, _i: number, segment: State<Segment>): Node
				local key = segment:peek().key
				return ui.div {
					id = `talos-side-segment-{key}`,
					h = BAR,
					min_w = if key == "free" then 0 else 2,
					w = function(): string
						return `{segment:get().share * 100}%`
					end,
					bg = function(): string
						return segment:get().ink
					end,
				}
			end, {
				key = function(s: Segment): string
					return s.key
				end,
				direction = "row",
				w_full = true,
			}),
		},
	})
end

local function context_details(context: () -> Context?, on_compaction: (() -> ())?): Node
	local list = ui.computed(function(): { Part }
		local c = context()
		return if c then used_parts(c) else {}
	end)
	local function window(): number
		local c = context()
		return if c then positive(c.window) else 0
	end
	local function buffer(): number
		local c = context()
		return if c then split(c).buffer else 0
	end
	local function free(): number
		local c = context()
		return if c then split(c).free else 0
	end
	local function archived(): number
		local c = context()
		return if c then positive(c.archived) else 0
	end
	local function compaction(): Compaction?
		local c = context()
		return if c then c.compaction else nil
	end
	local function value(): string
		local c = compaction()
		return if c then compaction_text(c) else ""
	end
	local chooser: Node
	if on_compaction then
		local act = on_compaction
		chooser = ds.Button {
			id = "talos-side-compaction",
			tone = "secondary",
			size = "xs",
			shrink = 0,
			on_click = function()
				act()
			end,
			ui.text { value, literal = true },
			ds.Icon { name = "alt-arrow-down", size = CHEVRON },
		}
	else
		chooser = small { value, id = "talos-side-compaction", shrink = 0, color = "$text.secondary" }
	end
	local copied = ui.use_state(false)
	local stop: (() -> ())? = nil
	return ui.column {
		id = "talos-side-details",
		w_full = true,
		gap = "$zeron.space.hair",
		ui.each(list, function(_p: Part, _i: number, part: State<Part>): Node
			local key = part:peek().key
			local label: any = if PART_INK[key] then ui.t(`chat.talos_side.part.{key}`) else key
			return legend(key, label, function(): number
				return part:get().tokens
			end, function(): string
				return share_of(part:get().tokens, window())
			end, PART_INK[key] or PART_INK.system)
		end, {
			key = function(p: Part): string
				return p.key
			end,
			w_full = true,
			gap = "$zeron.space.hair",
		}),
		ui.show(function(): boolean
			return archived() > 0
		end, legend("archived", ui.t("chat.talos_side.archived"), archived, function(): string
			return "—"
		end, ARCHIVED_INK)),
		ui.show(function(): boolean
			return buffer() > 0
		end, legend("buffer", ui.t("chat.talos_side.buffer"), buffer, function(): string
			return share_of(buffer(), window())
		end, EDGE)),
		ui.show(function(): boolean
			return window() > 0
		end, legend("free", ui.t("chat.talos_side.free"), free, function(): string
			return share_of(free(), window())
		end, nil)),
		ui.show(function(): boolean
			return compaction() ~= nil
		end, ui.row {
			w_full = true,
			px = "$space.1",
			pt = "$space.1",
			gap = "$space.2",
			items = "center",
			small { ui.t("chat.talos_side.compaction"), grow = 1, min_w = 0, truncate = true },
			chooser,
		}),
		ui.div {
			px = "$space.1",
			pt = "$space.1",
			ds.Button {
				id = "talos-side-export",
				tone = "secondary",
				size = "xs",
				on_click = function()
					local c = context()
					if c then
						ui.clipboard.write(ui.json.encode({ version = 1, context = c }))
						copied:set(true)
						if stop then
							stop()
						end
						stop = ui.after(1400, function()
							copied:set(false)
						end)
					end
				end,
				ui.text {
					function(): string
						return locale.s(if copied:get() then "chat.talos_side.export_done" else "chat.talos_side.export")
					end,
					literal = true,
				},
			},
		},
	}
end

local function context_section(
	context: () -> Context?,
	cost: () -> number,
	has_tasks: () -> boolean,
	on_compaction: (() -> ())?
): Node
	local function percent(): number?
		local c = context()
		return if c and type(c.percent) == "number" then c.percent else nil
	end
	local function archived(): number
		local c = context()
		return if c then positive(c.archived) else 0
	end
	local function has_details(): boolean
		local c = context()
		return c ~= nil and (#used_parts(c) > 0 or c.compaction ~= nil)
	end
	local function details_open(): boolean
		return is_open("context", not has_tasks())
	end
	return ui.column {
		id = "talos-side-context",
		w_full = true,
		gap = "$space.1",
		ui.row {
			w_full = true,
			h = "$zeron.menu.heading",
			px = "$space.1",
			gap = "$space.2",
			items = "center",
			caption(ui.t("chat.talos_side.context")),
			ui.div { grow = 1 },
			ui.show(function(): boolean
				return percent() ~= nil
			end, small {
				function(): string
					return `{percent() or 0}%`
				end,
				id = "talos-side-percent",
				tabular = true,
				color = function(): string
					return level(percent() or 0, "$text.tertiary")
				end,
			}),
		},
		context_bar(context),
		ui.show(function(): boolean
			return context() ~= nil
		end, amount("talos-side-active", ui.t("chat.talos_side.active"), function(): string
			local c = context()
			return locale.s("chat.talos_side.tokens", { count = ds.context_usage.grouped(if c then c.tokens else 0) })
		end, "$text.primary")),
		ui.show(function(): boolean
			return archived() > 0
		end, amount("talos-side-archived", ui.t("chat.talos_side.archived"), function(): string
			return locale.s("chat.talos_side.tokens", { count = ds.context_usage.grouped(archived()) })
		end, "$text.tertiary")),
		ui.show(function(): boolean
			return cost() > 0
		end, small {
			function(): string
				return locale.s("chat.talos_side.spent", { cost = string.format("$%.2f", cost()) })
			end,
			id = "talos-side-cost",
			px = "$space.1",
		}),
		ui.show(has_details, ui.row {
			id = "talos-side-details-toggle",
			role = "button",
			focusable = true,
			cursor = "pointer",
			expanded = details_open,
			self = "start",
			h = "$zeron.menu.heading",
			px = "$space.1",
			gap = "$space.1",
			items = "center",
			rounded = "$radius.sm",
			color = "$text.tertiary",
			hover = { bg = "$hover" },
			focus = control.ring,
			on_click = function()
				flip("context", not has_tasks())
			end,
			ds.Icon { name = chevron(details_open), size = CHEVRON },
			ui.text {
				function(): string
					return locale.s(if details_open() then "chat.talos_side.details_hide" else "chat.talos_side.details_show")
				end,
				literal = true,
				text_size = "$font.size.xs",
			},
		}),
		ui.show(function(): boolean
			return has_details() and details_open()
		end, context_details(context, on_compaction)),
	}
end

local function server_row(entry: State<Server>): Node
	local function state(): string
		local s = entry:get().state
		return if SERVER_INK[s] then s else "pending"
	end
	local function said(): string
		return locale.s(`chat.talos_side.mcp_state.{state()}`)
	end
	return ui.row {
		id = `talos-side-server-{entry:peek().name}`,
		w_full = true,
		px = "$space.1",
		gap = "$space.2",
		items = "center",
		ui.div {
			w = DOT,
			h = DOT,
			shrink = 0,
			rounded = "$radius.full",
			role = "img",
			label = said,
			bg = function(): string
				return SERVER_INK[state()]
			end,
			border = function(): number
				return if state() == "disabled" then 1 else 0
			end,
			border_color = EDGE,
		},
		small {
			function(): string
				return entry:get().name
			end,
			grow = 1,
			min_w = 0,
			truncate = true,
			color = function(): string
				return if state() == "disabled" then "$text.tertiary" else "$text.primary"
			end,
		},
		ui.show(function(): boolean
			return state() ~= "connected"
		end, small {
			said,
			shrink = 0,
			color = function(): string
				return if state() == "failed" then "$danger" else "$text.tertiary"
			end,
		}),
	}
end

local function mcp_section(servers: () -> { Server }, on_mcp: (() -> ())?): Node
	local function count(state: string): number
		local n = 0
		for _, server in servers() do
			if server.state == state then
				n += 1
			end
		end
		return n
	end
	local function collapsible(): boolean
		return #servers() > COLLAPSIBLE_OVER
	end
	local function open(): boolean
		return not collapsible() or is_open("mcp", true)
	end
	local limit = if on_mcp then MCP_VISIBLE else math.huge
	local list = ui.computed(function(): { Server }
		local out: { Server } = {}
		for _, server in servers() do
			if #out >= limit then
				break
			end
			table.insert(out, server)
		end
		return out
	end)
	local body: { [any]: any } = {
		w_full = true,
		gap = "$space.1",
		ui.each(list, function(_s: Server, _i: number, entry: State<Server>): Node
			return server_row(entry)
		end, {
			key = function(s: Server): string
				return s.name
			end,
			w_full = true,
			gap = "$space.1",
		}),
	}
	local action: Action? = nil
	if on_mcp then
		local act = on_mcp
		action = {
			run = act,
			label = ui.t("chat.talos_side.mcp_open"),
			toggle_label = function(): string
				return locale.s(if open() then "chat.talos_side.mcp_collapse" else "chat.talos_side.mcp_expand")
			end,
		}
		table.insert(body, ui.show(function(): boolean
			return #servers() > MCP_VISIBLE
		end, ds.Button {
			id = "talos-side-mcp-more",
			tone = "ghost",
			size = "xs",
			self = "start",
			on_click = function()
				act()
			end,
			ui.text {
				function(): string
					return locale.s("chat.talos_side.mcp_more", { count = `{#servers() - MCP_VISIBLE}` })
				end,
				literal = true,
			},
		}))
	end
	return ui.column {
		id = "talos-side-mcp",
		w_full = true,
		gap = "$space.1",
		heading {
			id = "mcp",
			title = "MCP",
			count = function(): string
				return `{count("connected")}/{#servers()}`
			end,
			summary = function(): string
				local text = locale.s("chat.talos_side.mcp_active", { count = `{count("connected")}` })
				local failed = count("failed")
				if failed > 0 then
					text ..= ", " .. locale.s("chat.talos_side.mcp_failed", { count = `{failed}` })
				end
				return text
			end,
			open = open,
			collapsible = collapsible,
			toggle = function()
				flip("mcp", true)
			end,
			action = action,
		},
		ui.show(open, ui.column(body)),
	}
end

local function ring(running: boolean): Node
	return ui.canvas {
		w = MARK,
		h = MARK,
		shrink = 0,
		draw = function(c, w, h)
			local r = w / 2 - 2
			if running then
				c:stroke(ui.path():arc(w / 2, h / 2, r, 0, 360), "$accent", 1.5)
				c:fill(ui.path():arc(w / 2, h / 2, r * 0.45, 0, 360), "$accent")
			else
				c:stroke(ui.path():arc(w / 2, h / 2, r, 0, 360), EDGE, 1.5)
			end
		end,
	}
end

local function pause(): Node
	return ui.canvas {
		w = MARK,
		h = MARK,
		shrink = 0,
		draw = function(c, w, h)
			c:rect(w / 2 - 4, 3, 2.5, h - 6, "$warning", 1)
			c:rect(w / 2 + 1.5, 3, 2.5, h - 6, "$warning", 1)
		end,
	}
end

local function mark(status: () -> string): Node
	return ui.row {
		w = MARK,
		h = "$font.line.sm",
		shrink = 0,
		items = "center",
		justify = "center",
		role = "img",
		label = function(): string
			return locale.s(`chat.talos_side.status.{status()}`)
		end,
		ui.switch(status, {
			pending = ring(false),
			running = ring(true),
			completed = ds.Icon { name = "check-circle", size = MARK, color = "$success" },
			failed = ds.Icon { name = "close-circle", size = MARK, color = "$danger" },
			suspended = pause(),
		}),
	}
end

local function task_row(task: State<Task>): Node
	local function status(): string
		local s = task:get().status
		return if TASK_INK[s] then s else "pending"
	end
	return ui.row {
		id = `talos-side-task-{task:peek().id}`,
		w_full = true,
		px = "$space.1",
		gap = "$space.2",
		items = "start",
		mark(status),
		ui.text {
			function(): string
				return task:get().title
			end,
			literal = true,
			wrap = true,
			grow = 1,
			min_w = 0,
			text_size = "$font.size.sm",
			line_height = "$font.line.sm",
			weight = function(): string
				return if status() == "running" then "$font.weight.medium" else "$font.weight.regular"
			end,
			color = function(): string
				return TASK_INK[status()]
			end,
		},
	}
end

local function todo_section(groups: () -> { Group }): Node
	local list = ui.computed(groups)
	local function totals(): (number, number)
		local done, total = 0, 0
		for _, group in list:get() do
			for _, task in group.tasks do
				total += 1
				if task.status == "completed" then
					done += 1
				end
			end
		end
		return done, total
	end
	local function collapsible(): boolean
		local _, total = totals()
		return total > COLLAPSIBLE_OVER
	end
	local function open(): boolean
		return not collapsible() or is_open("todo", true)
	end
	local function many(): boolean
		return #list:get() > 1
	end
	return ui.column {
		id = "talos-side-todo",
		w_full = true,
		gap = "$space.1",
		heading {
			id = "todo",
			title = ui.t("chat.talos_side.todo"),
			count = function(): string
				local done, total = totals()
				return `{done}/{total}`
			end,
			summary = function(): string
				local done, total = totals()
				if done == total then
					return locale.s("chat.talos_side.todo_done")
				end
				return locale.s("chat.talos_side.todo_remaining", { count = `{total - done}` })
			end,
			open = open,
			collapsible = collapsible,
			toggle = function()
				flip("todo", true)
			end,
		},
		ui.show(open, ui.column {
			w_full = true,
			ui.each(list, function(_g: Group, _i: number, group: State<Group>): Node
				local tasks = ui.computed(function(): { Task }
					return group:get().tasks
				end)
				return ui.column {
					w_full = true,
					gap = "$space.1",
					ui.show(many, small {
						function(): string
							return group:get().title
						end,
						w_full = true,
						wrap = true,
						px = "$space.1",
					}),
					ui.each(tasks, function(_t: Task, _j: number, task: State<Task>): Node
						return task_row(task)
					end, {
						key = function(t: Task): string
							return t.id
						end,
						w_full = true,
						gap = "$space.1",
					}),
				}
			end, {
				key = function(g: Group): string
					return g.title
				end,
				w_full = true,
				gap = "$space.2",
			}),
		}),
	}
end

local function footer_line(id: string, icon: any, text: () -> string, ink: (() -> string)?, tip: (() -> string)?): Node
	return ui.row {
		id = id,
		w_full = true,
		min_h = "$zeron.menu.heading",
		px = "$space.2",
		gap = "$space.2",
		items = "center",
		color = ink or "$text.tertiary",
		tooltip = if tip then ds.Tooltip.of(tip) else nil,
		ds.Icon { name = icon, size = MARK },
		ui.text { text, literal = true, grow = 1, min_w = 0, truncate = true, text_size = "$font.size.xs" },
	}
end

local function footer(side: () -> LiveSide?, on_model: (() -> ())?): (Node, () -> boolean)
	local function model(): string
		local name, effort = field(side, "model"), field(side, "effort")
		return if effort ~= "" then `{name} · {effort}` else name
	end
	local function mode(): string
		return field(side, "permissions")
	end
	local function folder(): string
		local name = place(field(side, "location"), field(side, "project"))
		return name
	end
	local function branch(): string
		local _, name = place(field(side, "location"), field(side, "project"))
		return name or ""
	end
	local function has_model(): boolean
		return field(side, "model") ~= ""
	end
	local function shown(): boolean
		return has_model() or mode() ~= "" or folder() ~= ""
	end
	local picker: Node
	if on_model then
		local act = on_model
		picker = ds.Button {
			id = "talos-side-model",
			tone = "ghost",
			size = "sm",
			w_full = true,
			justify = "start",
			px = "$space.2",
			description = function(): string
				return locale.s("chat.talos_side.model")
			end,
			on_click = function()
				act()
			end,
			ds.Icon { name = "bot", size = MARK },
			small { model, grow = 1, min_w = 0, truncate = true, color = "$text.secondary" },
		}
	else
		picker = footer_line("talos-side-model", "bot", model)
	end
	local node = ui.column {
		id = "talos-side-footer",
		w_full = true,
		shrink = 0,
		p = "$space.2",
		gap = "$zeron.space.hair",
		border_sides = { 1, 0, 0, 0 },
		border_color = "$border.subtle",
		ui.show(has_model, picker),
		ui.show(function(): boolean
			return mode() ~= ""
		end, footer_line("talos-side-permissions", "shield-check", function(): string
			local now = mode()
			return if PERMISSION_INK[now] then locale.s(`chat.talos_side.permission.{now}`) else now
		end, function(): string
			return PERMISSION_INK[mode()] or "$text.tertiary"
		end)),
		ui.show(function(): boolean
			return folder() ~= ""
		end, footer_line("talos-side-folder", "folder", function(): string
			return tail(folder())
		end, nil, folder)),
		ui.show(function(): boolean
			return branch() ~= ""
		end, footer_line("talos-side-branch", "git-branch", branch)),
	}
	return node, shown
end

local M = {}

M.Side = ui.component(function(props: Props): Node
	local side = props.side
	local function context(): Context?
		local now = side()
		local c = if now then now.context else nil
		return if c and positive(c.tokens) > 0 then c else nil
	end
	local function cost(): number
		local now = side()
		return if now then positive(now.cost) else 0
	end
	local function servers(): { Server }
		local now = side()
		return (if now then now.mcp else nil) or {}
	end
	local function groups(): { Group }
		local now = side()
		local out: { Group } = {}
		for _, group in (if now then now.groups else nil) or {} do
			if group.tasks and #group.tasks > 0 then
				table.insert(out, group)
			end
		end
		return out
	end
	local function has_tasks(): boolean
		return #groups() > 0
	end
	local function has_context(): boolean
		return context() ~= nil or cost() > 0
	end
	local function has_servers(): boolean
		return #servers() > 0
	end
	local function limits(): { TalosLimits.Limit }
		local now = side()
		return (if now then now.limits else nil) or {}
	end
	local function has_limits(): boolean
		return props.on_limit ~= nil and #limits() > 0
	end
	local foot, has_footer = footer(side, props.on_model)
	local function has_data(): boolean
		return field(side, "title") ~= "" or has_context() or has_limits() or has_servers() or has_tasks() or has_footer()
	end
	return ui.column {
		id = "talos-side",
		w = WIDTH,
		h_full = true,
		min_h = 0,
		shrink = 0,
		border_sides = { 0, 0, 0, 1 },
		border_color = "$border.subtle",
		ui.scroll {
			id = "talos-side-scroll",
			w_full = true,
			grow = 1,
			min_h = 0,
			overscroll = "contain",
			ui.column {
				w_full = true,
				p = "$space.2",
				gap = "$space.4",
				ui.show(function(): boolean
					return not has_data()
				end, small { ui.t("chat.talos_side.empty"), id = "talos-side-empty", w_full = true, wrap = true, px = "$space.1" }),
				ui.show(has_data, ui.text {
					function(): string
						local title = field(side, "title")
						return if title ~= "" then title else locale.s("chat.talos_side.new_session")
					end,
					id = "talos-side-title",
					literal = true,
					w_full = true,
					wrap = true,
					lines = 2,
					px = "$space.1",
					text_size = "$font.size.md",
					line_height = "$font.line.md",
					weight = "$font.weight.medium",
					color = "$text.primary",
				}),
				ui.show(has_context, context_section(context, cost, has_tasks, props.on_compaction)),
				ui.show(has_limits, TalosLimits.section(limits, { caption = caption, small = small, level = level }, function(kind: TalosLimits.Kind, value: number?)
					if props.on_limit then
						props.on_limit(kind, value)
					end
				end)),
				ui.show(has_servers, mcp_section(servers, props.on_mcp)),
				ui.show(has_tasks, todo_section(groups)),
			},
		},
		ui.show(has_footer, foot),
	}
end)

return M
