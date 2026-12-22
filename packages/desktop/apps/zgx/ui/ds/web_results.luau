-- A web search, opened in the activity: what was searched, the sources as rows that open the page, and the answer the search model gave.
-- Reads Talos's web_search output (answer, "Fonti:" / "Sources:" numbered "title - url", "Ricerche:" / "Searches:" joined by " · ").

local Icon = require("@self/icon")
local Links = require("@self/links")
local Markdown = require("@self/markdown")
local control = require("@self/control")

local M = {}

export type Source = { title: string, url: string, host: string }
export type Results = { answer: string, sources: { Source }, queries: { string } }

local function trim(s: string): string
	return (string.match(s, "^%s*(.-)%s*$")) or ""
end

local function host_of(url: string): string
	local host = string.match(url, "^%a[%w+.-]*://([^/?#]+)") or url
	return (string.gsub(host, "^www%.", ""))
end

function M.parse(text: string): Results?
	local answer, sources, queries = {}, {}, {}
	local section = "answer"
	local found = false
	for line in string.gmatch(text .. "\n", "([^\n]*)\n") do
		local head = string.match(line, "^(%a+):")
		if head == "Fonti" or head == "Sources" then
			section, found = "sources", true
		elseif head == "Ricerche" or head == "Searches" then
			found = true
			for q in string.gmatch(string.sub(line, #head + 2) .. " · ", "(.-) · ") do
				if trim(q) ~= "" then
					table.insert(queries, trim(q))
				end
			end
			section = "tail"
		elseif head == "Modello" or head == "Model" then
			section = "tail"
		elseif section == "sources" then
			local title, url = string.match(line, "^%s*%d+%.%s+(.-)%s+%-%s+(https?://%S+)%s*$")
			if url then
				table.insert(sources, { title = if trim(title) ~= "" then trim(title) else host_of(url), url = url, host = host_of(url) })
			end
		elseif section == "answer" then
			table.insert(answer, line)
		end
	end
	if not found then
		return nil
	end
	return { answer = trim(table.concat(answer, "\n")), sources = sources, queries = queries }
end

-- The results of a finished web search row, or nil when it isn't one (or isn't Talos's).
function M.of(t: { kind: string?, output: string? }): Results?
	if t.kind ~= "web" or type(t.output) ~= "string" then
		return nil
	end
	return M.parse(t.output :: string)
end

local function source_row(s: Source): Node
	return ui.row {
		w_full = true,
		min_w = 0,
		h = 26,
		px = "$space.2",
		gap = "$space.2",
		items = "center",
		rounded = "$radius.md",
		hover = { bg = "$hover" },
		active = { bg = "$pressed" },
		focusable = true,
		focus = control.ring,
		cursor = "pointer",
		selectable = false,
		label = s.title,
		tooltip = s.url,
		on_click = function()
			Links.open(s.url)
		end,
		ui.div { color = "$text.tertiary", shrink = 0, Icon { name = "global", size = 12 } },
		ui.text { s.title, literal = true, shrink = 1, min_w = 0, truncate = true, text_size = "$font.size.sm", color = "$text.primary" },
		ui.text { s.host, literal = true, shrink = 0, truncate = true, max_w = ui.raw(220, "a site's name"), text_size = "$font.size.xs", color = "$text.tertiary" },
		ui.div { grow = 1 },
		ui.div { color = "$text.tertiary", shrink = 0, Icon { name = "arrow-up-right", size = 12 } },
	}
end

M.View = ui.component(function(props: { tool: () -> any }): Node
	local r = M.of(props.tool()) or { answer = "", sources = {}, queries = {} }
	local rows = {}
	for _, s in r.sources do
		table.insert(rows, source_row(s))
	end
	return ui.column {
		w_full = true,
		min_w = 0,
		px = "$space.2",
		py = "$space.2",
		gap = "$space.2",
		if #r.queries > 0
			then ui.row {
				px = "$space.2",
				gap = "$space.1",
				items = "center",
				min_w = 0,
				ui.div { color = "$text.tertiary", shrink = 0, Icon { name = "magnifer", size = 12 } },
				ui.text { table.concat(r.queries, " · "), literal = true, shrink = 1, truncate = true, text_size = "$font.size.xs", color = "$text.tertiary" },
			}
			else nil,
		if #rows > 0 then ui.column { w_full = true, min_w = 0, table.unpack(rows) } else nil,
		if r.answer ~= ""
			then ui.div {
				w_full = true,
				min_w = 0,
				px = "$space.2",
				pt = if #rows > 0 then "$space.1" else 0,
				Markdown { text = r.answer, small = true, ink = "$text.secondary", open = Links.open },
			}
			else nil,
	}
end)

return M
