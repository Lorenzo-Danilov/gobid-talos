local M = {}

export type Run = { t: string, fg: string?, bg: string?, b: number?, d: number?, i: number?, u: number?, r: number? }
export type Frame = {
	columns: number,
	background: string,
	foreground: string,
	cursor: { row: number, col: number }?,
	lines: { { Run } },
	panel_open: boolean?,
	waiting: boolean?,
}
export type Part = { col: number, n: number, text: string, block: boolean, run: Run }
export type Cell = { w: number, h: number, size: number }

M.RATIO, M.LINE = 0.6, 1.3
M.SIZE_MIN, M.SIZE_MAX = 6, 14

local BLOCKS: { [string]: { number } } = {
	["█"] = { 0, 0, 1, 1 },
	["▀"] = { 0, 0, 1, 0.5 },
	["▄"] = { 0, 0.5, 1, 0.5 },
	["▌"] = { 0, 0, 0.5, 1 },
	["▐"] = { 0.5, 0, 0.5, 1 },
	["▁"] = { 0, 0.875, 1, 0.125 },
	["▂"] = { 0, 0.75, 1, 0.25 },
	["▃"] = { 0, 0.625, 1, 0.375 },
	["▅"] = { 0, 0.375, 1, 0.625 },
	["▆"] = { 0, 0.25, 1, 0.75 },
	["▇"] = { 0, 0.125, 1, 0.875 },
	["─"] = { 0, 0.48, 1, 0.06 },
	["━"] = { 0, 0.45, 1, 0.12 },
	["│"] = { 0.46, 0, 0.1, 1 },
	["┃"] = { 0.42, 0, 0.18, 1 },
}

local WIDE = {
	{ 0x1100, 0x115F },
	{ 0x2E80, 0xA4CF },
	{ 0xAC00, 0xD7A3 },
	{ 0xF900, 0xFAFF },
	{ 0xFE30, 0xFE6F },
	{ 0xFF00, 0xFF60 },
	{ 0xFFE0, 0xFFE6 },
	{ 0x1F300, 0x1F64F },
	{ 0x1F680, 0x1F6FF },
	{ 0x1F900, 0x1F9FF },
}
local PLAIN_END = 0x250

function M.width(cp: number): number
	if cp == 0x200D or (cp >= 0xFE00 and cp <= 0xFE0F) or (cp >= 0x300 and cp <= 0x36F) then
		return 0
	end
	for _, span in WIDE do
		if cp >= span[1] and cp <= span[2] then
			return 2
		end
	end
	return 1
end

function M.parts(runs: { Run }): ({ Part }, number)
	local out: { Part } = {}
	local col = 0
	for _, run in runs do
		local open: Part? = nil
		if utf8.len(run.t) then
			for _, cp in utf8.codes(run.t) do
				local ch = utf8.char(cp)
				local n = M.width(cp)
				local block = BLOCKS[ch] ~= nil
				local last = open
				local plain = cp < PLAIN_END
				if last and (n == 0 or (plain and not last.block and (last :: any).plain)) then
					last.text ..= ch
					last.n += n
				elseif last and block and last.block and last.text == ch then
					last.n += n
				elseif n > 0 then
					local part: any = { col = col, n = n, text = ch, block = block, run = run, plain = plain }
					open = part
					table.insert(out, part)
				end
				col += n
			end
		end
	end
	return out, col
end

local function channel(hex: string, at: number): number
	return tonumber(string.sub(hex, at, at + 1), 16) or 0
end

function M.dim(fg: string, bg: string): string
	if #fg ~= 7 or #bg ~= 7 then
		return fg
	end
	local function mix(at: number): number
		return math.floor(channel(fg, at) * 0.6 + channel(bg, at) * 0.4 + 0.5)
	end
	return string.format("#%02x%02x%02x", mix(2), mix(4), mix(6))
end

function M.inks(run: Run, frame: Frame): (string, string?)
	local fg, bg = run.fg or frame.foreground, run.bg
	if run.r then
		fg, bg = bg or frame.background, fg
	end
	if run.d then
		fg = M.dim(fg, bg or frame.background)
	end
	return fg, bg
end

function M.cell(frame: Frame, w: number, h: number): Cell
	local columns, rows = math.max(1, frame.columns), math.max(1, #frame.lines)
	local size = math.min(w / columns / M.RATIO, h / rows / M.LINE)
	size = math.clamp(math.floor(size * 4) / 4, M.SIZE_MIN, M.SIZE_MAX)
	return { w = size * M.RATIO, h = size * M.LINE, size = size }
end

function M.at(frame: Frame, cell: Cell, x: number, y: number): (number, number)
	local col = math.clamp(math.floor(x / cell.w) + 1, 1, math.max(1, frame.columns))
	local row = math.clamp(math.floor(y / cell.h) + 1, 1, math.max(1, #frame.lines))
	return col, row
end

function M.draw(c: any, frame: Frame, cell: Cell, font: string)
	local advance = c:measure_text("0", { size = cell.size, font = font })
	local size = if advance > 0 then cell.size * cell.w / advance else cell.size
	c:rect(0, 0, frame.columns * cell.w, #frame.lines * cell.h, frame.background)
	for r, runs in frame.lines do
		local y = (r - 1) * cell.h
		for _, part in (M.parts(runs)) do
			local fg, bg = M.inks(part.run, frame)
			local x, w = part.col * cell.w, part.n * cell.w
			if bg then
				c:rect(x, y, w, cell.h, bg)
			end
			local shape = if part.block then BLOCKS[part.text] else nil
			if shape and shape[3] == 1 then
				c:rect(x, y + shape[2] * cell.h, w, shape[4] * cell.h, fg)
			elseif shape then
				for i = 0, part.n - 1 do
					c:rect(x + (i + shape[1]) * cell.w, y, shape[3] * cell.w, cell.h, fg)
				end
			elseif string.find(part.text, "%S") then
				c:text(part.text, x, y + cell.h / 2, {
					size = size,
					font = font,
					color = fg,
					weight = if part.run.b then 700 else 400,
					italic = part.run.i ~= nil,
					baseline = "middle",
				})
			end
			if part.run.u then
				c:rect(x, y + cell.h - 1, w, 1, fg)
			end
		end
	end
	local cursor = frame.cursor
	if cursor then
		c:rect((cursor.col - 1) * cell.w, (cursor.row - 1) * cell.h, math.max(1, cell.w * 0.2), cell.h, frame.foreground)
	end
end

local NAMED: { [string]: string } = {
	Enter = "enter",
	Escape = "escape",
	Tab = "tab",
	Backspace = "backspace",
	Delete = "delete",
	Space = "space",
	[" "] = "space",
	ArrowUp = "up",
	ArrowDown = "down",
	ArrowLeft = "left",
	ArrowRight = "right",
	Up = "up",
	Down = "down",
	Left = "left",
	Right = "right",
	PageUp = "pageup",
	PageDown = "pagedown",
	Home = "home",
	End = "end",
}

function M.key(e: any): string?
	if e.cmd or e.ctrl or e.meta then
		return nil
	end
	local named = NAMED[e.key]
	if named == "tab" and e.shift then
		return "shift+tab"
	elseif named == "enter" and e.alt then
		return "alt+enter"
	elseif named then
		return named
	end
	return if not e.alt and utf8.len(e.key) == 1 then e.key else nil
end

return M
