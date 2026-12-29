--!strict

local WORDS: { [string]: boolean } = {}
for word in string.gmatch(
	"import from export async await function const let var return if else for while in of new class extends type interface enum fn pub use mod struct impl match mut self def end then local do elif try except catch throw raise with as and or not true false null nil None True False package func go select where insert into values create table",
	"%S+"
) do
	WORDS[word] = true
end

local INK = { word = "#ef8b7a", text = "#a8d59d", note = "#7c8088", number = "#e9b872", plain = "#dcdce0" }

local M = {}

function M.spans(line: string): { any }
	local out: { any } = {}
	local at = 1
	local plain = ""
	local function put(text: string, ink: string)
		if ink == INK.plain then
			plain ..= text
			return
		end
		if plain ~= "" then
			table.insert(out, ui.span { plain, color = INK.plain, literal = true })
			plain = ""
		end
		table.insert(out, ui.span { text, color = ink, literal = true })
	end
	while at <= #line do
		local rest = string.sub(line, at)
		local quote = string.match(rest, "^[\"'`]")
		local note = string.match(rest, "^//.*$") or string.match(rest, "^#%s.*$") or string.match(rest, "^%-%-.*$")
		local word = string.match(rest, "^[%a_][%w_]*")
		local number = string.match(rest, "^%d[%d%._]*")
		local taken: string
		if quote then
			local close = string.find(rest, quote, 2, true)
			taken = string.sub(rest, 1, close or #rest)
			put(taken, INK.text)
		elseif note then
			taken = note
			put(taken, INK.note)
		elseif word then
			taken = word
			put(taken, if WORDS[word] then INK.word else INK.plain)
		elseif number then
			taken = number
			put(taken, INK.number)
		else
			taken = string.match(rest, "^[^%w_\"'`/#%-]+") or string.sub(rest, 1, 1)
			put(taken, INK.plain)
		end
		at += #taken
	end
	if plain ~= "" then
		table.insert(out, ui.span { plain, color = INK.plain, literal = true })
	end
	return out
end

return M
