local Button = require("@self/button")
local Icon = require("@self/icon")
local Markdown = require("@self/markdown")
local SelectionMenu = require("@self/selection_menu")
local Tabs = require("@self/tabs")
local locale = require("@self/locale")

local M = {}

export type Sheet = { name: string, hidden: boolean, columns: { string }, rows: { { [string]: string } }, truncated: boolean }
export type Slide = { number: number, hidden: boolean, title: string, blocks: { any } }
export type Model = {
	kind: "document" | "sheets" | "slides",
	blocks: { any }?,
	sheets: { Sheet }?,
	slides: { Slide }?,
	truncated: boolean,
}
export type Props = {
	name: string,
	load: () -> any,
	page: boolean?,
	on_link: ((target: string) -> ())?,
	on_open_default: (() -> ())?,
	failed: (reason: string) -> Node,
}

local REASONS = { broken = true, too_large = true, protected = true, unsupported = true, elsewhere = true }
local SAMPLE_ROWS = 200
local CHAR, CELL_PAD, NARROWEST, WIDEST = 7, 24, 64, 320
local NUMBER_WIDTH = 60

function M.reason(code: string): string
	return if REASONS[code] then locale.s(`ds.doc_preview.failed.{code}`) else code
end

local function readable_runs(runs: { any }): { any }
	local out: { any } = {}
	for i, run in runs do
		if run.picture then
			local alt = run.x
			out[i] = { x = if alt ~= "" then locale.s("ds.doc_preview.picture_named", { alt = alt }) else locale.s("ds.doc_preview.picture"), i = true }
		else
			out[i] = run
		end
	end
	return out
end

local readable: (blocks: { any }) -> { any }
local function readable_row(row: { any }): { any }
	local out: { any } = {}
	for i, cell in row do
		out[i] = readable_runs(cell)
	end
	return out
end
function readable(blocks: { any }): { any }
	local out: { any } = {}
	for i, b in blocks do
		local made = table.clone(b)
		if b.t == "p" or b.t == "h" then
			made.s = readable_runs(b.s)
		elseif b.t == "ul" or b.t == "ol" then
			made.items = {}
			for k, item in b.items do
				made.items[k] = readable(item)
			end
		elseif b.t == "quote" then
			made.b = readable(b.b)
		elseif b.t == "table" then
			made.head = readable_row(b.head)
			made.rows = {}
			for k, row in b.rows do
				made.rows[k] = readable_row(row)
			end
		end
		out[i] = made
	end
	return out
end

local function measured(content: { [any]: any }): Node
	content.w_full = true
	content.min_w = 0
	content.max_w = ui.theme.get("zeron.prose.measure") :: number?
	content.px = "$space.6"
	return ui.column { w_full = true, items = "center", ui.column(content) }
end

local function nothing(): Node
	return ui.column {
		w_full = true,
		h_full = true,
		items = "center",
		justify = "center",
		ui.text { locale.t("ds.doc_preview.empty"), text_size = "$font.size.md", color = "$text.tertiary" },
	}
end

local function words(blocks: { any }, open: ((target: string) -> ())?): Node
	return Markdown { text = "", blocks = readable(blocks), open = open }
end

local function has_nothing(now: Model?): boolean
	local content: { any }? = if now then (now.blocks or now.slides or now.sheets) :: any else nil
	return content == nil or #content == 0
end

local function document(model: State<Model?>, open: ((target: string) -> ())?): Node
	local blocks = ui.computed(function(): { any }
		local now = model:get()
		return if now and now.blocks then now.blocks else {}
	end)
	return ui.list {
		label = locale.t("ds.doc_preview.document") :: any,
		w_full = true,
		h_full = true,
		measured = true,
		height = 44,
		scrollbar = true,
		data = blocks,
		row = function(block: any, index: State<number>): Node
			return measured {
				pt = if index:peek() == 1 then "$space.5" else "$space.4",
				pb = function(): any
					return if index:get() == #blocks:get() then "$space.5" else 0
				end,
				words({ block }, open),
			}
		end,
	}
end

local function slides(model: State<Model?>, open: ((target: string) -> ())?): Node
	local list = ui.computed(function(): { Slide }
		local now = model:get()
		return if now and now.slides then now.slides else {}
	end)
	return ui.list {
		label = locale.t("ds.doc_preview.slides") :: any,
		w_full = true,
		h_full = true,
		measured = true,
		height = 240,
		scrollbar = true,
		data = list,
		row = function(slide: Slide): Node
			return measured {
				py = "$space.3",
				ui.column {
					w_full = true,
					min_w = 0,
					gap = "$space.3",
					p = "$space.5",
					rounded = "$radius.xl",
					border = 1,
					border_color = "$border",
					ui.text {
						locale.t(if slide.hidden then "ds.doc_preview.slide_hidden" else "ds.doc_preview.slide", { n = tostring(slide.number) }),
						text_size = "$font.size.xs",
						color = "$text.tertiary",
					},
					if slide.title ~= "" then words({ { t = "h", l = 2, s = { { x = slide.title } } } }, nil) else nil,
					if #slide.blocks > 0 then words(slide.blocks, open) else nil,
				},
			}
		end,
	}
end

local function columns_of(sheet: Sheet): { GridColumn }
	local out: { GridColumn } = { { id = "#", title = "", width = NUMBER_WIDTH, align = "end" } }
	for _, name in sheet.columns do
		local longest, numbers, filled = #name, true, false
		for i = 1, math.min(#sheet.rows, SAMPLE_ROWS) do
			local value = sheet.rows[i][name]
			if value then
				longest = math.max(longest, utf8.len(value) or #value)
				filled = true
				numbers = numbers and (tonumber(value) ~= nil or i == 1)
			end
		end
		table.insert(out, {
			id = name,
			title = name,
			width = math.clamp(longest * CHAR + CELL_PAD, NARROWEST, WIDEST),
			align = if filled and numbers then "end" else "start",
		})
	end
	return out
end

local function sheet_name(sheet: Sheet): string
	return if sheet.hidden then locale.s("ds.doc_preview.sheet_hidden", { name = sheet.name }) else sheet.name
end

local SheetGrid = ui.component(function(props: { sheet: Sheet }): Node
	local sheet = props.sheet
	if #sheet.rows == 0 then
		return nothing()
	end
	return ui.data_grid {
		label = sheet_name(sheet),
		w_full = true,
		h_full = true,
		columns = ui.use_state(columns_of(sheet)),
		rows = ui.use_state(sheet.rows :: { any }),
	}
end)

local function sheets(model: State<Model?>, chosen: State<number>): Node
	return ui.presence(function(): any
		return model:get()
	end, function(now: any): Node
		local list: { Sheet } = if now and now.sheets then now.sheets else {}
		if chosen:peek() > #list then
			chosen:set(1)
		end
		local options: { any } = {}
		for i, sheet in list do
			table.insert(options, { value = i, label = sheet_name(sheet) })
		end
		return ui.column {
			w_full = true,
			h_full = true,
			min_h = 0,
			ui.scroll_x {
				w_full = true,
				h = 36,
				shrink = 0,
				px = "$space.4",
				border_sides = { 0, 0, 1, 0 },
				border_color = "$border.subtle",
				Tabs { value = chosen, options = options, rule = false, label = locale.t("ds.doc_preview.sheets") :: any },
			},
			ui.presence(function(): number
				return chosen:get()
			end, function(i: number): Node
				return SheetGrid { sheet = list[i] }
			end, { w_full = true, grow = 1, h = 0 }),
		}
	end, { w_full = true, h_full = true })
end

local function about(model: State<Model?>, page: boolean?): () -> string
	return function(): string
		local now = model:get()
		local kind = if page then "page" elseif now and now.kind == "sheets" then "sheets" else "layout"
		local said = locale.s(`ds.doc_preview.simplified.{kind}`)
		return if now and now.truncated then `{said} {locale.s("ds.doc_preview.truncated")}` else said
	end
end

M.View = ui.component(function(props: Props): Node
	local model = ui.use_state(nil :: Model?)
	local reason = ui.use_state(nil :: string?)
	local chosen = ui.use_state(1)
	local asked = 0
	ui.effect(function()
		asked += 1
		local mine = asked
		local ok, reading = pcall(props.load)
		if not ok or reading == nil then
			reason:set("broken")
			return
		end
		reading:after(function(found: Model)
			if mine == asked then
				ui.batch(function()
					reason:set(nil)
					model:set(found)
				end)
			end
		end, function(err: any)
			if mine == asked then
				reason:set(if type(err) == "table" and err.message then tostring(err.message) else tostring(err))
			end
		end)
	end)
	ui.on_cleanup(function()
		asked += 1
	end)
	return ui.presence(function(): string
		local why = reason:get()
		if why then
			return `failed\0{why}`
		end
		local now = model:get()
		return if now then now.kind else "loading"
	end, function(state: string): Node
		local why = string.match(state, "^failed%z(.*)$")
		if why then
			return props.failed(M.reason(why))
		elseif state == "loading" then
			return ui.column {
				w_full = true,
				h_full = true,
				items = "center",
				justify = "center",
				ui.text { locale.t("ds.doc_preview.loading"), text_size = "$font.size.md", color = "$text.tertiary" },
			}
		end
		return ui.column {
			w_full = true,
			h_full = true,
			min_h = 0,
			ui.row {
				role = "status",
				w_full = true,
				shrink = 0,
				min_h = 36,
				px = "$space.4",
				py = "$space.1",
				gap = "$space.2",
				items = "center",
				border_sides = { 0, 0, 1, 0 },
				border_color = "$border.subtle",
				ui.div { shrink = 0, color = "$text.tertiary", Icon { name = "info-circle", size = 14 } },
				ui.text { about(model, props.page), literal = true, wrap = true, grow = 1, min_w = 0, text_size = "$font.size.sm", color = "$text.secondary" },
				if props.on_open_default
					then Button { locale.t("ds.file_viewer.binary.open_default"), tone = "secondary", size = "sm", on_click = props.on_open_default }
					else nil,
			},
			SelectionMenu {
				w_full = true,
				grow = 1,
				h = 0,
				ui.presence(function(): boolean
					return has_nothing(model:get())
				end, function(empty: boolean): Node
					return if empty then nothing() elseif state == "sheets" then sheets(model, chosen) elseif state == "slides" then slides(model, props.on_link) else document(model, props.on_link)
				end, { w_full = true, h_full = true }),
			},
		}
	end, { w_full = true, h_full = true })
end)

return M
