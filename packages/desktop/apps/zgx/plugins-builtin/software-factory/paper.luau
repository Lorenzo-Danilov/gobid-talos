--!strict

local Icon = require("@ds/icon")
local code = require("./code")
local look = require("./look")

local ROWS, CELLS = 9, 4

local M = {}

local function cells(line: string): { string }
	local out, now, quoted = {}, "", false
	for at = 1, #line do
		local mark = string.sub(line, at, at)
		if mark == '"' then
			quoted = not quoted
		elseif not quoted and (mark == "," or mark == ";" or mark == "\t") then
			table.insert(out, now)
			now = ""
		else
			now ..= mark
		end
	end
	table.insert(out, now)
	return out
end

local function sheet(lines: { string }, most: number, big: boolean): Node
	local out: { [any]: any } = { w_full = true }
	for i, line in lines do
		if i > most then
			break
		end
		local row: { [any]: any } = { w_full = true, bg = if i == 1 then "$hover" else nil }
		for j, cell in cells(line) do
			if big or j <= CELLS then
				table.insert(row, ui.div { grow = 1, basis = 0, min_w = 0, px = if big then 10 else 6, py = if big then 7 else 4, ui.text { if cell == "" then " " else cell, literal = true, truncate = true, text_size = if big then 12 else 9, weight = if i == 1 then 600 else 400, color = if i == 1 then "$text.primary" else "$text.secondary" } })
			end
		end
		table.insert(out, ui.row(row :: any))
		table.insert(out, look.rule())
	end
	return ui.column(out :: any)
end

local function source(lines: { string }, most: number, size: number): Node
	local out: { [any]: any } = { w_full = true, p = if size > 10 then 16 else 10 }
	for i, line in lines do
		if i > most then
			break
		end
		table.insert(out, ui.rich { font = "$font.mono", text_size = size, line_height = size * 1.55, wrap = size > 10, w_full = true, overflow = "hidden", table.unpack(code.spans(if line == "" then " " else line)) })
	end
	return ui.column(out :: any)
end

local function page(lines: { string }): Node
	local out: { [any]: any } = { w_full = true, px = 14, py = 12, gap = 4 }
	for _, line in lines do
		local title = string.match(line, "^#+%s+(.+)$")
		local text = string.gsub(title or line, "[*`_]", "")
		if string.match(text, "%S") and #out < ROWS then
			table.insert(out, ui.text { text, literal = true, wrap = title == nil, lines = if title then 1 else 2, truncate = title ~= nil, w_full = true, text_size = if title then 11 else 9, line_height = if title then 16 else 13, weight = if title then 600 else 400, color = if title then "$text.primary" else "$text.secondary" })
		end
	end
	return ui.column(out :: any)
end

function M.Small(file: any): Node
	if file.kind == "table" then
		return sheet(file.lines, ROWS, false)
	elseif file.kind == "document" then
		return page(file.lines)
	elseif file.kind == "code" then
		return ui.div { w_full = true, h_full = true, bg = "#16171a", source(file.lines, ROWS, 8.5) }
	elseif file.kind == "image" then
		return ui.image { src = file.full, w_full = true, h_full = true, fit = "cover", aria_hidden = true }
	end
	return ui.overlay { w_full = true, h_full = true, items = "center", justify = "center", color = "$text.tertiary", Icon { name = "document", size = 26 } }
end

local function split(text: string): { string }
	local out = {}
	for line in string.gmatch(text .. "\n", "([^\n]*)\n") do
		table.insert(out, line)
	end
	return out
end

function M.Table(text: string): Node
	return sheet(split(text), 400, true)
end

function M.Code(text: string): Node
	return ui.div { w_full = true, rounded = 12, bg = "#16171a", overflow = "hidden", source(split(text), 400, 12) }
end

return M
