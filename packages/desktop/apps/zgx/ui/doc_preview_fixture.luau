require("@app/files_stub")
local api = require("@app/screens/files/api") :: any

local away = ui.state("test_preview_away", false)
local asked = ui.state("test_preview_asked", "")
local rev = ui.state("test_preview_rev", 1)
local slow = ui.state("test_preview_slow", false)
local held: { () -> () } = {}

local PAGE = "<h1>Aste</h1><script>steal()</script><p>Lotti</p>"
local NAMES = { "atto.docx", "conti.xlsx", "deck.pptx", "rotto.docx", "chiuso.xlsx", "vuoto.xlsx", "bianco.docx", "vecchio.doc", "pagina.html" }

local function settle(value: any, err: string?, prompt: boolean?): any
	return {
		after = function(_: any, ok: (any) -> (), bad: ((any) -> ())?)
			local function run()
				if err then
					if bad then
						bad({ message = err })
					end
				else
					ok(value)
				end
			end
			if slow:peek() and not prompt then
				table.insert(held, run)
			else
				ui.after(1, run)
			end
		end,
	}
end

local function note(what: string)
	asked:set(`{asked:peek()},{what}`)
end

local function words(text: string): any
	return { t = "p", s = { { x = text } } }
end

local function long(): { any }
	local out: { any } = {
		{ t = "h", l = 1, s = { { x = `Verbale {rev:peek()}` } } },
		{ t = "p", s = { { x = "Testo " }, { x = "forte", b = true }, { x = " **non markdown** <b>x</b> " }, { x = "sito", a = "https://gobidgroup.com" } } },
		{ t = "p", s = { { x = "timbro", picture = true } } },
		{ t = "ul", start = 1, items = { { words("primo"), { t = "ol", start = 3, items = { { words("terzo") } } } } } },
		{ t = "table", head = { { { x = "Voce" } }, { { x = "Euro" } } }, rows = { { { { x = "Affitto" } }, { { x = "900" } } } } },
	}
	for i = 1, 300 do
		table.insert(out, words(`Riga {i}`))
	end
	return out
end

local MODELS: { [string]: () -> any } = {
	["atto.docx"] = function()
		return { kind = "document", truncated = true, blocks = long() }
	end,
	["conti.xlsx"] = function()
		return {
			kind = "sheets",
			truncated = false,
			sheets = {
				{ name = "Gennaio", hidden = false, truncated = false, columns = { "A", "B" }, rows = { { ["#"] = "1", A = "Voce", B = "Euro" }, { ["#"] = "4", A = "Affitto", B = "900" } } },
				{ name = "Note", hidden = true, truncated = false, columns = { "A" }, rows = { { ["#"] = "1", A = "Riservato" } } },
			},
		}
	end,
	["deck.pptx"] = function()
		return {
			kind = "slides",
			truncated = false,
			slides = {
				{ number = 1, hidden = false, title = "Inizio", blocks = { words("Benvenuti") } },
				{ number = 2, hidden = true, title = "", blocks = { words("Appunti") } },
			},
		}
	end,
	["bianco.docx"] = function()
		return { kind = "document", truncated = false, blocks = {} }
	end,
	["vuoto.xlsx"] = function()
		return { kind = "sheets", truncated = false, sheets = {} }
	end,
}

local list = api.list
api.list = function(target: any, dir: string): any
	local inner = list(target, dir)
	return {
		after = function(_: any, ok: (any) -> (), bad: ((any) -> ())?)
			inner:after(function(listing: any)
				if dir == "" then
					for _, name in NAMES do
						table.insert(listing.entries, { name = name, path = name, dir = false, kind = "file", size = 2048, ignored = false, readonly = false, rev = "r1" })
					end
					listing.here = not away:peek()
				end
				ok(listing)
			end, bad)
		end,
	}
end

local read = api.read
api.read = function(target: any, path: string): any
	if not table.find(NAMES, path) then
		return read(target, path)
	end
	local file = { checkout = "c1", path = path, hash = `h{rev:peek()}`, size = 2048, truncated = false, here = not away:peek() } :: any
	if path == "pagina.html" then
		file.text, file.encoding, file.line_ending, file.size = PAGE, "utf8", "lf", #PAGE
	else
		file.encoding = "binary"
	end
	return settle(file, nil, true)
end

api.office = function(_target: any, path: string): any
	note(`office:{path}`)
	if away:peek() then
		return settle(nil, "elsewhere")
	elseif path == "rotto.docx" then
		return settle(nil, "broken")
	elseif path == "chiuso.xlsx" then
		return settle(nil, "protected")
	end
	return settle(MODELS[path]())
end

api.page = function(text: string): any
	note(`page:{#text}`)
	return settle({ kind = "document", truncated = false, blocks = { { t = "h", l = 1, s = { { x = "Aste" } } }, words(if string.find(text, "Nuovo", 1, true) then "Nuovo" else "Lotti") } })
end

ui.command {
	id = "preview_release",
	title = "Let the held answers go, the last first",
	run = function()
		local now = held
		held = {}
		slow:set(false)
		for i = #now, 1, -1 do
			now[i]()
		end
	end,
}
ui.command {
	id = "preview_line",
	title = "Go to a line of the page",
	run = function()
		local Workspace = require("@app/screens/files/workspace") :: any
		Workspace.show_line("pane:here:/proj", "pagina.html", { line = 1 })
	end,
}
ui.command {
	id = "preview_changes",
	title = "The document changed on disk",
	run = function()
		rev:set(rev:peek() + 1)
		local key = "here:/proj"
		local n = (api.events:peek()[key] or 1) + 1
		local frames = api.frames
		api.frames = function(asked_key: string, since: number): any
			api.frames = frames
			return { { n = n - 1, key = asked_key, resync = false, changes = { { kind = "modified", path = "atto.docx" } } } }
		end
		api.events:set_key(key, n)
	end,
}

return require("@app/files_fixture")
