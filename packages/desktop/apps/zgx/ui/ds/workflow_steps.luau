-- A workflow run inside the transcript: one line "Workflow <name>" that opens, like the composer's to-do list, one row per step (checked when done, the working dots while it runs, an empty ring
-- while it waits, red when it failed). A row opens like an accordion on what the step printed, live while it runs.

local Icon = require("@self/icon")
local status = require("@self/status")

export type Step = {
	id: string,
	name: string,
	state: "done" | "doing" | "pending" | "failed" | "stopped",
	last: string?,
	note: string?,
	output: string?,
}

export type Props = {
	key: string,
	title: () -> string,
	steps: () -> { Step },
	live: () -> boolean,
}

-- Rows opened by the user, by step id; the running step is open until the user closes it.
local OPEN = ui.state("workflow_steps_open", {} :: { [string]: boolean })

local OUTPUT_LINES = 40

local function ring(size: number, doing: boolean): Node
	return ui.canvas {
		w = size,
		h = size,
		shrink = 0,
		draw = function(c, w, h)
			local r = w / 2 - 1
			if doing then
				c:stroke(ui.path():arc(w / 2, h / 2, r, 0, 360), "$accent", 1.5)
				c:fill(ui.path():arc(w / 2, h / 2, r * 0.4, 0, 360), "$accent")
			else
				c:stroke(ui.path():arc(w / 2, h / 2, r, 0, 360), "$border.strong", 1.5)
			end
		end,
	}
end

local function tail(text: string?): string
	local lines = {}
	for line in string.gmatch(text or "", "[^\n]+") do
		table.insert(lines, line)
	end
	local from = math.max(1, #lines - OUTPUT_LINES + 1)
	return table.concat(lines, "\n", from)
end

local function row(step: State<Step>, live: () -> boolean): Node
	local id = step:peek().id
	local function now(): Step
		return step:get()
	end
	local function has_output(): boolean
		local o = now().output
		return o ~= nil and o ~= ""
	end
	local function opened(): boolean
		local chosen = OPEN:get()[id]
		if chosen ~= nil then
			return chosen and has_output()
		end
		return false
	end
	local glyph = ui.div {
		w = 14,
		h = 14,
		shrink = 0,
		items = "center",
		justify = "center",
		ui.show(function()
			return now().state == "done"
		end, ui.div { color = "$success", Icon { name = "check-circle", size = 14 } }),
		ui.show(function()
			local s = now().state
			return s == "failed" or s == "stopped"
		end, ui.div { color = "$danger", Icon { name = "close-circle", size = 14 } }),
		ui.show(function()
			return now().state == "doing" and live()
		end, status.StatusIcon { kind = "working", size = 14 }),
		ui.show(function()
			return now().state == "doing" and not live()
		end, ring(12, true)),
		ui.show(function()
			return now().state == "pending"
		end, ring(10, false)),
	}
	return ui.column {
		w_full = true,
		ui.row {
			id = `workflow-step-{id}`,
			w_full = true,
			min_h = 26,
			px = "$space.2",
			py = "$space.1",
			gap = "$space.2",
			items = "start",
			role = "button",
			rounded = "$radius.md",
			cursor = function()
				return if has_output() then "pointer" else nil
			end,
			hover = { bg = "$hover" },
			label = function()
				return now().name
			end,
			on_click = function()
				if has_output() then
					OPEN:set_key(id, not opened())
				end
			end,
			ui.div { h = 18, shrink = 0, items = "center", glyph },
			ui.text {
				function()
					return now().name
				end,
				literal = true,
				shrink = 0,
				text_size = "$font.size.md",
				line_height = "$font.line.md",
				weight = function()
					return if now().state == "doing" then "$font.weight.medium" else "$font.weight.regular"
				end,
				color = function()
					local s = now().state
					return if s == "done" then "$text.tertiary" elseif s == "pending" then "$text.secondary" else "$text.primary"
				end,
			},
			ui.text {
				function()
					local s = now()
					if s.state == "doing" and s.last and s.last ~= "" then
						return s.last
					end
					return s.note or ""
				end,
				literal = true,
				grow = 1,
				min_w = 0,
				truncate = true,
				font = "$font.mono",
				text_size = "$font.size.xs",
				line_height = "$font.line.md",
				color = function()
					local s = now().state
					return if s == "failed" or s == "stopped" then "$danger" else "$text.tertiary"
				end,
			},
			ui.show(has_output, ui.div {
				h = 18,
				shrink = 0,
				items = "center",
				color = "$text.tertiary",
				ui.show(opened, Icon { name = "alt-arrow-down", size = 12 }, Icon { name = "alt-arrow-right", size = 12 }),
			}),
		},
		ui.show(opened, ui.div {
			self = "stretch",
			min_w = 0,
			ml = ui.raw(30, "under the step name, past its glyph"),
			mr = "$space.2",
			mb = "$space.1",
			px = "$space.3",
			py = "$space.2",
			rounded = "$radius.md",
			bg = "$hover",
			ui.text {
				function()
					return tail(now().output)
				end,
				literal = true,
				wrap = true,
				w_full = true,
				font = "$font.mono",
				text_size = "$font.size.sm",
				color = "$text.secondary",
			},
		}),
	}
end

-- Workflow blocks the user opened, by key: closed they show one line ("Workflow <name>", the step that runs,
-- how many are done); open they show the flow, step by step, like the to-do list.
local BLOCKS_OPEN = ui.state("workflow_blocks_open", {} :: { [string]: boolean })

local M = {}

-- Just the steps, for the composer's dock: its Workflow tab shows them under the Todo one.
function M.Rows(steps: State<{ Step }>, live: () -> boolean): Node
	return ui.column {
		w_full = true,
		role = "list",
		pb = "$space.1",
		ui.each(steps, function(_s: Step, _i: number, srow: State<Step>): Node
			return row(srow, live)
		end, {
			key = function(s: Step): string
				return s.id
			end,
			w_full = true,
		}),
	}
end

M.Block = ui.component(function(props: Props): Node
	local steps = ui.computed(props.steps)
	local key = props.key
	local function counts(): (number, number)
		local done, total = 0, 0
		for _, s in steps:get() do
			total += 1
			if s.state == "done" then
				done += 1
			end
		end
		return done, total
	end
	local function failed(): boolean
		for _, s in steps:get() do
			if s.state == "failed" or s.state == "stopped" then
				return true
			end
		end
		return false
	end
	local function ended_ok(): boolean
		local done, total = counts()
		return total > 0 and done == total
	end
	local function opened(): boolean
		return BLOCKS_OPEN:get()[key] == true
	end
	-- Closed: the step that runs (or the failed one), as the to-do pill shows the current item.
	local function current(): string
		for _, s in steps:get() do
			if s.state == "doing" then
				return if s.last and s.last ~= "" then `{s.name} — {s.last}` else s.name
			end
		end
		for _, s in steps:get() do
			if s.state == "failed" or s.state == "stopped" then
				return if s.note then `{s.name} — {s.note}` else s.name
			end
		end
		return ""
	end
	local head_glyph = ui.div {
		w = 16,
		h = 16,
		shrink = 0,
		items = "center",
		justify = "center",
		ui.show(function()
			return props.live()
		end, status.StatusIcon { kind = "working", size = 16 }),
		ui.show(function()
			return not props.live() and ended_ok()
		end, ui.div { color = "$success", Icon { name = "check-circle", size = 16 } }),
		ui.show(function()
			return not props.live() and failed()
		end, ui.div { color = "$danger", Icon { name = "close-circle", size = 16 } }),
		ui.show(function()
			return not props.live() and not ended_ok() and not failed()
		end, ui.div { color = "$text.secondary", Icon { name = "checklist", size = 16 } }),
	}
	return ui.column {
		id = `workflow-{key}`,
		w_full = true,
		max_w = 640,
		p = "$space.1",
		rounded = "$radius.lg",
		border = 1,
		border_color = "$border",
		ui.row {
			id = `workflow-head-{key}`,
			w_full = true,
			h = 30,
			px = "$space.2",
			gap = "$space.2",
			items = "center",
			role = "button",
			cursor = "pointer",
			rounded = "$radius.md",
			hover = { bg = "$hover" },
			label = props.title,
			on_click = function()
				BLOCKS_OPEN:set_key(key, if opened() then nil else true)
			end,
			head_glyph,
			ui.text { "Workflow", literal = true, shrink = 0, text_size = "$font.size.md", weight = "$font.weight.medium", color = "$text.primary" },
			ui.text { props.title, literal = true, shrink = 0, truncate = true, max_w = ui.raw(220, "a workflow's name"), text_size = "$font.size.md", color = "$text.secondary" },
			ui.text {
				function()
					return if opened() then "" else current()
				end,
				literal = true,
				grow = 1,
				min_w = 0,
				truncate = true,
				text_size = "$font.size.sm",
				color = function()
					return if failed() then "$danger" else "$text.tertiary"
				end,
			},
			ui.text {
				function()
					local done, total = counts()
					return `{done}/{total}`
				end,
				shrink = 0,
				text_size = "$font.size.md",
				color = "$text.tertiary",
			},
			ui.div {
				shrink = 0,
				color = "$text.tertiary",
				ui.show(opened, Icon { name = "alt-arrow-down", size = 12 }, Icon { name = "alt-arrow-right", size = 12 }),
			},
		},
		ui.show(opened, ui.column {
			w_full = true,
			role = "list",
			ui.each(steps, function(_s: Step, _i: number, srow: State<Step>): Node
				return row(srow, props.live)
			end, {
				key = function(s: Step): string
					return s.id
				end,
				w_full = true,
			}),
		}),
	}
end)

return M
