local ds = require("@ds")
local ListRow = require("@ds/list_row").ListRow
local locale = require("@ds/locale")
local TalosLive = require("@app/screens/chat/talos_live")
local Rows = require("@app/screens/chat/talos_rows")

local M = {}

type Kind = Rows.Kind
type Row = Rows.Row

local LIST_H, ROW_H = 360, 36

local shown = ui.state("talos_pick_shown", false)
local kind = ui.state("talos_pick_kind", "model" :: Kind)
local chat = ui.state("talos_pick_chat", nil :: string?)
local rows = ui.state("talos_pick_rows", nil :: { Row }?)
local failed = ui.state("talos_pick_failed", nil :: string?)
local query = ui.state("talos_pick_query", "")

local METHOD: { [string]: string } = { model = "models", effort = "models", resume = "saved" }

function M.open(which: Kind, id: string)
	ui.batch(function()
		kind:set(which)
		chat:set(id)
		rows:set(nil)
		failed:set(nil)
		query:set("")
		shown:set(true)
	end)
	TalosLive.call(id, METHOD[which]):after(function(reply: any)
		if chat:peek() == id and kind:peek() == which then
			rows:set(Rows.rows_of(which, reply, locale.s("chat.talos_pick.default_effort")))
		end
	end, function(err: any)
		if chat:peek() == id and kind:peek() == which then
			failed:set(tostring(err))
		end
	end)
end

local function choose(row: Row)
	local id, which = chat:peek(), kind:peek()
	shown:set(false)
	if not id then
		return
	end
	if which == "resume" then
		TalosLive.resume(id, row.value)
	else
		TalosLive.run(id, `/{which} {row.value}`)
	end
end

local function row_of(row: Row): Node
	return ListRow {
		h = ui.raw(ROW_H, "a row of the virtual list"),
		id = `talos-pick-{row.value}`,
		role = "option",
		label = row.label,
		selected = function(): boolean
			return row.current
		end,
		on_click = function()
			choose(row)
		end,
		ui.row {
			w_full = true,
			items = "center",
			gap = "$space.2",
			h_full = true,
			px = "$space.3",
			ui.text { row.label, literal = true, grow = 1, min_w = 0, truncate = true, text_size = "$font.size.md", color = "$text.primary" },
			if row.detail then ui.text { row.detail, literal = true, shrink = 0, text_size = "$font.size.sm", color = "$text.tertiary" } else nil,
			if row.current then ds.Icon { name = "check", size = 14, color = "$zeron.tone.accent.ink" } else nil,
		},
	}
end

local filtered = ui.computed(function(): { Row }
	return Rows.matching(rows:get() or {}, query:get())
end)

function M.Overlay(): Node
	return ds.Dialog {
		open = shown,
		title = function(): string
			return locale.s(`chat.talos_pick.{kind:get()}`)
		end,
		size = "md",
		cancel = false,
		build = function(): Node
			return ui.column {
				id = "talos-pick",
				w_full = true,
				gap = "$space.2",
				ds.TextField {
					value = query,
					name = ui.t("chat.talos_pick.search") :: any,
					placeholder = ui.t("chat.talos_pick.search") :: any,
					icon = "magnifer",
					w_full = true,
					autofocus = true,
					on_key = function(e: any): boolean?
						local first = filtered:peek()[1]
						if e.key == "Enter" and first then
							choose(first)
							return true
						end
						return nil
					end,
				},
				ui.text {
					function(): string
						local err = failed:get()
						if err then
							return locale.s("chat.talos_panel.failed", { error = err })
						elseif not rows:get() then
							return locale.s("chat.talos_pick.loading")
						end
						return if #filtered:get() == 0 then locale.s("chat.talos_pick.none") else locale.s("chat.talos_pick.count", { n = #filtered:get() })
					end,
					text_size = "$font.size.sm",
					color = "$text.tertiary",
				},
				ui.list {
					id = "talos-pick-list",
					w_full = true,
					h = ui.raw(LIST_H, "the list's height, the same as it narrows"),
					data = filtered,
					height = ROW_H,
					key = function(row: Row): string
						return row.value
					end,
					row = function(row: Row?): Node
						return if type(row) == "table" then row_of(row) else ui.div {}
					end,
				},
			}
		end,
	} :: any
end

return M
