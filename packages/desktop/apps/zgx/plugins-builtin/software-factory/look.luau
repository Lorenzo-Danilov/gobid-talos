--!strict

local M = {}

local DARK = {
	background = "#191919",
	["zeron.window"] = "#101010",
	["zeron.menu.solid"] = "#28272a",
	["text.primary"] = "#f1f1ef",
	["text.secondary"] = "#a9a9a6",
	["text.tertiary"] = "#8b8b88",
	["border.subtle"] = "#ffffff12",
	["border.strong"] = "#ffffff30",
	border = "#ffffff1a",
	warning = "#ecb87e",
	success = "#93c2a8",
	["zeron.tone.warning.wash"] = "#ecb87e14",
	["zeron.tone.warning.edge"] = "#ecb87e66",
	["zeron.tone.success.wash"] = "#93c2a814",
	["zeron.tone.success.edge"] = "#93c2a83d",
}

local PAPER = {
	person = { "#1e1d20", "$zeron.menu.solid" },
	factory = { "#232225", "$zeron.menu.solid" },
	outside = { "#201e1b", "$zeron.tone.warning.wash" },
	outside_edge = { "#4b4136", "$zeron.tone.warning.edge" },
	outside_tile = { "#3a3531", "$zeron.tone.warning.edge" },
	outside_ink = { "#cbb699", "$warning" },
}

local MAKERS: { [string]: string } = {
	codex = "Codex",
	["claude-code"] = "Claude Code",
	cursor = "Cursor",
	gemini = "Gemini",
	opencode = "OpenCode",
}

local function dark(): boolean
	return string.find(ui.theme.kind(), "dark", 1, true) ~= nil
end

function M.theme(): any
	return if dark() then DARK else ui.theme.current:get()
end

function M.paper(kind: string): () -> string
	return function(): string
		return PAPER[kind][if dark() then 1 else 2]
	end
end

function M.maker(harness: string): string
	return MAKERS[harness] or harness
end

function M.dot(tone: any, size: number?): Node
	local side = size or 6
	return ui.div { w = side, h = side, shrink = 0, rounded = "$radius.full", bg = tone }
end

function M.rule(): Node
	return ui.div { w_full = true, h = 1, shrink = 0, bg = "$border.subtle" }
end

function M.plain(props: any): any
	props.p = props.p or 0
	props.h = props.h or "auto"
	props.bg = props.bg or "#00000000"
	props.hover = props.hover or { bg = props.bg }
	props.active = props.active or { bg = if type(props.bg) == "string" then props.bg else "$pressed" }
	props.cursor = "pointer"
	return props
end

function M.initials(name: string): string
	local out, n = "", 0
	for word in string.gmatch(name, "%S+") do
		n += 1
		if n <= 2 then
			out ..= utf8.char(utf8.codepoint(word, 1))
		end
	end
	return string.upper(out)
end

return M
