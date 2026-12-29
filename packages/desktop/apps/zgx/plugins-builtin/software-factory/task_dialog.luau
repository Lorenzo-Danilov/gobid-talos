--!strict

local Dialog = require("@ds/dialog").Dialog
local TextArea = require("@ds/text_area")
local Button = require("@ds/button")
local Text = require("@ds/text")
local Surface = require("@ds/surface")
local Icon = require("@ds/icon")
local Markdown = require("@ds/markdown")
local banner = require("@ds/banner")

return function(zeron: any, Runner: any): any
	local function way(props: { title: string, when: string, icon: string, on_click: () -> () }): Node
		return Surface {
			class = "factory-way",
			kind = "raised",
			on_click = props.on_click,
			label = props.title,
			w_full = true,
			px = "$space.3",
			py = "$space.2",
			ui.row {
				w_full = true,
				gap = "$space.3",
				items = "center",
				Icon { name = props.icon :: any, size = 15 },
				ui.column {
					grow = 1,
					min_w = 0,
					Text { props.title, style = "body", weight = 600 },
					if props.when ~= "" then Text { props.when, style = "caption", tone = "secondary", wrap = true } else nil,
				},
			},
		}
	end

	local function notes(task: any): Node?
		if #task.notes == 0 then
			return nil
		end
		local list: { [any]: any } = { w_full = true, gap = "$space.4", p = "$space.3" }
		for i = #task.notes, 1, -1 do
			local note = task.notes[i]
			table.insert(list, ui.column { w_full = true, gap = "$space.1", Text { note.from, style = "label", tone = "tertiary" }, Markdown { text = note.text, small = true } })
		end
		return Surface {
			kind = "sunken",
			w_full = true,
			ui.column(list :: any),
		}
	end

	return ui.component(function(props: { open: State<string?>, step: (task: any, id: string) -> any }): Node
		local note = ui.use_state("")
		local shown = ui.use_state(false)
		local last = ui.use_state(nil :: string?)
		ui.effect(function()
			local id = props.open:get()
			if id then
				last:set(id)
				note:set("")
			end
			shown:set(id ~= nil)
		end)
		ui.effect(function()
			if not shown:get() then
				props.open:set(nil)
			end
		end)
		local function task(): any
			local row = Runner.rows:get()[last:get() or ""]
			return if row then row.task else nil
		end
		local function close()
			shown:set(false)
		end

		local function actions(id: string, now: any): { Node }
			local list: { Node } = {}
			local wait = now.state.wait
			if now.state.is ~= "needs_person" or not wait then
				return list
			end
			local why = wait.why
			if why == "in_chat" then
				return list
			end
			table.insert(list, TextArea { value = note, name = zeron.s("task.note"), placeholder = zeron.s(if why == "question" then "task.answer_hint" else "task.note_hint"), rows = 2, max_rows = 8, w_full = true })
			if why == "question" then
				table.insert(list, Button {
					zeron.t("task.answer"),
					tone = "accent",
					w_full = true,
					disabled = function(): boolean
						return string.match(note:get(), "%S") == nil
					end,
					on_click = function()
						Runner.resume(id, note:peek())
						close()
					end,
				})
				return list
			end
			if why ~= "person_step" then
				table.insert(list, way {
					title = zeron.s(if why == "approval" then "task.approve" else "task.retry"),
					when = "",
					icon = if why == "approval" then "check" else "refresh",
					on_click = function()
						Runner.resume(id, note:peek())
						close()
					end,
				})
			end
			local step = props.step(now, now.step)
			if why == "approval" or not step then
				return list
			end
			for _, following in step.next do
				local to = following.to
				local next_step = if to.kind == "step" then props.step(now, to.step) else nil
				table.insert(list, way {
					title = if to.kind == "end" then zeron.s("task.finish") else zeron.s("task.go", { step = if next_step then next_step.title else to.step }),
					when = following.when,
					icon = if to.kind == "end" then "check-circle" else "arrow-right",
					on_click = function()
						Runner.decide(id, to, note:peek())
						close()
					end,
				})
			end
			return list
		end

		local function body(): Node
			return ui.presence(function(): string
				local row = Runner.rows:get()[last:get() or ""]
				return if row then `{row.id}:{row.saved}` else ""
			end, function(): Node
				local id = last:peek() or ""
				local row = Runner.rows:peek()[id]
				if not row then
					return ui.div {}
				end
				local now = row.task
				local wait = now.state.wait
				local step = props.step(now, now.step)
				return ui.column {
					w_full = true,
					gap = "$space.3",
					Text { if step then step.title else now.step, style = "label", tone = "tertiary" },
					if now.brief ~= "" then Text { now.brief, style = "body", tone = "secondary", wrap = true } else nil,
					if wait
						then banner.Callout {
							tone = if wait.why == "failed" or wait.why == "unclear" then "warning" else "info",
							title = zeron.s(`wait.{wait.why}`),
							body = if wait.about and wait.about ~= "" then wait.about else zeron.s(`help.{wait.why}`),
						}
						else nil,
					ui.column { w_full = true, gap = "$space.2", table.unpack(actions(id, now)) },
					notes(now),
					ui.row {
						w_full = true,
						gap = "$space.2",
						items = "center",
						if row.chat
							then Button {
								zeron.t("task.chat"),
								tone = "secondary",
								size = "sm",
								on_click = function()
									close()
									Runner.open_chat(id)
								end,
							}
							else nil,
						ui.div { grow = 1 },
						Button {
							zeron.t("task.remove"),
							tone = "ghost",
							size = "sm",
							on_click = function()
								close()
								Runner.remove(id)
							end,
						},
					},
				}
			end, { w_full = true, enter = { opacity = { 0, 1 }, duration = 140 }, exit = { opacity = 0, duration = 60 }, mode = "wait" })
		end

		return Dialog {
			open = shown,
			title = function(): string
				local now = task()
				return if now then now.title else ""
			end,
			size = "md",
			cancel = zeron.t("task.close"),
			build = body,
		}
	end)
end
