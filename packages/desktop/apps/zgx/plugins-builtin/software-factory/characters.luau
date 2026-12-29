--!strict

type Character = { ink: string, light: string, dark: string, draw: string, eyes: { number } }

local INDIGO = { ink = "#a09cf0", light = "#c9c6fa", dark = "#6f6ac4" }
local BLUE = { ink = "#3f8fe2", light = "#8cc0f5", dark = "#2766ab" }
local MAGENTA = { ink = "#b467c9", light = "#dba3ea", dark = "#834596" }
local PINK = { ink = "#e6769f", light = "#f7b3ca", dark = "#ab4a70" }
local TEAL = { ink = "#17b7c8", light = "#7fe0ea", dark = "#0e7f8c" }
local STEEL = { ink = "#6da2be", light = "#aed0e0", dark = "#467389" }

local function made(inks: any, draw: string, eyes: { number }): Character
	return { ink = inks.ink, light = inks.light, dark = inks.dark, draw = draw, eyes = eyes }
end

local TOOTH = '<rect x="10.2" y="2" width="3.6" height="5" rx="1.2" fill="{i}" transform="rotate(%d 12 12)"/>'
local TEETH = ""
for turn = 0, 315, 45 do
	TEETH ..= string.format(TOOTH, turn)
end

local CHARACTERS: { [string]: Character } = {
	clipboard = made(STEEL, '<rect x="4.5" y="4" width="15" height="17.5" rx="2.4" fill="{i}"/><rect x="8.6" y="2.2" width="6.8" height="4" rx="1.4" fill="{l}"/><rect x="8" y="17" width="8" height="1.5" rx=".7" fill="{d}"/>', { 9.4, 14.6, 11.6 }),
	window = made(INDIGO, '<rect x="2.5" y="4" width="19" height="16" rx="2.6" fill="{i}"/><path d="M2.5 8.6V6.6A2.6 2.6 0 0 1 5.1 4h13.8a2.6 2.6 0 0 1 2.6 2.6v2z" fill="{l}"/>', { 9, 15, 13.6 }),
	briefcase = made(INDIGO, '<path d="M8.5 7V5.4A1.9 1.9 0 0 1 10.4 3.500h3.200A1.9 1.9 0 0 1 15.5 5.400V7" fill="none" stroke="{l}" stroke-width="1.900"/><rect x="2.5" y="6.600" width="19" height="14" rx="2.600" fill="{i}"/><path d="M2.500 15.600h19" stroke="{d}" stroke-width="1.500"/>', { 9, 15, 11.4 }),
	database = made(INDIGO, '<path d="M4.500 6v12.200c0 1.700 3.400 3 7.500 3s7.500-1.300 7.500-3V6z" fill="{i}"/><ellipse cx="12" cy="5.800" rx="7.500" ry="3" fill="{l}"/><path d="M4.500 16.500c0 1.600 3.400 2.900 7.500 2.900s7.500-1.300 7.500-2.900" fill="none" stroke="{d}" stroke-width="1.200"/>', { 9.2, 14.8, 12.6 }),
	shield = made(INDIGO, '<path d="M12 2.200l8.500 2.900v6.400c0 5.200-3.700 8.700-8.500 10.300-4.800-1.600-8.500-5.100-8.500-10.300V5.100z" fill="{i}"/><path d="M12 2.200l8.500 2.900v6.400c0 5.200-3.700 8.700-8.500 10.300z" fill="{d}" opacity=".35"/>', { 9, 15, 10.8 }),
	magnifier = made(BLUE, '<path d="M15.500 15.500l5.300 5.300" stroke="{d}" stroke-width="3.600" stroke-linecap="round"/><circle cx="10.300" cy="10.300" r="7.900" fill="{i}"/><circle cx="10.300" cy="10.300" r="5.300" fill="{l}"/>', { 8.2, 12.4, 10.2 }),
	gear = made(STEEL, TEETH .. '<circle cx="12" cy="12" r="7.400" fill="{i}"/><circle cx="12" cy="12" r="5" fill="{l}" opacity=".45"/>', { 9.8, 14.2, 11.8 }),
	rocket = made(BLUE, '<path d="M7.500 11.500L3.500 16v4.800l4.500-2.300zM16.500 11.500l4 4.500v4.800L16 18.500z" fill="{l}"/><path d="M12 1.800c3.900 2.900 5.400 6.900 5.400 10.900v6H6.600v-6c0-4 1.500-8 5.400-10.900z" fill="{i}"/><path d="M9.500 18.700h5L12 22.400z" fill="#f2a65a"/>', { 9.8, 14.2, 11.4 }),
	book = made(PINK, '<rect x="4.500" y="2.500" width="15.500" height="19" rx="2.400" fill="{i}"/><path d="M8.300 2.500H6.900a2.400 2.400 0 0 0-2.400 2.400v14.200a2.400 2.400 0 0 0 2.400 2.400h1.400z" fill="{l}"/>', { 11.6, 16.4, 11 }),
	binoculars = made(INDIGO, '<path d="M5 5h4.500v7H3.200zM14.500 5H19l1.800 7h-6.300z" fill="{d}"/><rect x="9" y="8.500" width="6" height="4" fill="{d}"/><circle cx="7" cy="15" r="5" fill="{i}"/><circle cx="17" cy="15" r="5" fill="{i}"/><circle cx="7" cy="15" r="3" fill="{l}"/><circle cx="17" cy="15" r="3" fill="{l}"/>', { 7, 17, 15 }),
	bubble = made(MAGENTA, '<path d="M6 3.500h12a3.500 3.500 0 0 1 3.500 3.500v6.500A3.500 3.500 0 0 1 18 17h-4.500L8 21.500V17H6a3.500 3.500 0 0 1-3.500-3.500V7A3.500 3.500 0 0 1 6 3.500z" fill="{i}"/>', { 9, 15, 10 }),
	phone = made(BLUE, '<rect x="6" y="1.800" width="12" height="20.400" rx="2.800" fill="{i}"/><rect x="7.800" y="4.600" width="8.400" height="12.800" rx="1" fill="{l}" opacity=".55"/>', { 9.9, 14.1, 10.6 }),
	tag = made(BLUE, '<path d="M8.700 5.500h10.800a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8.700a2 2 0 0 1-1.500-.700L2.300 12l4.900-5.800a2 2 0 0 1 1.500-.700z" fill="{i}"/><circle cx="6.500" cy="12" r="1.200" fill="{l}"/>', { 11.6, 17, 11.8 }),
	flag = made(STEEL, '<path d="M4.500 3v18.500" stroke="{l}" stroke-width="2" stroke-linecap="round"/><path d="M5.500 3.800h15l-3.300 5.200 3.300 5.200h-15z" fill="{i}"/>', { 9.4, 14, 8.8 }),
	key = made(STEEL, '<path d="M11.500 11.500l9 9M17 17l2.600-2.600M14.500 14.500l2.300-2.300" stroke="{d}" stroke-width="2.600" stroke-linecap="round"/><circle cx="8.500" cy="8.500" r="6.500" fill="{i}"/>', { 6.3, 10.7, 8.2 }),
	bell = made(MAGENTA, '<circle cx="12" cy="19.700" r="2.300" fill="{l}"/><path d="M12 2.400c-4.300 0-6.600 3.100-6.600 6.900v4.300L3.200 18h17.600l-2.200-4.400V9.300c0-3.800-2.300-6.900-6.600-6.900z" fill="{i}"/>', { 9.4, 14.6, 11 }),
	heart = made(MAGENTA, '<path d="M12 21.300C5 16.300 2.300 12.600 2.300 8.800A5 5 0 0 1 12 6.700a5 5 0 0 1 9.700 2.100c0 3.800-2.700 7.500-9.700 12.500z" fill="{i}"/>', { 8.8, 15.2, 10.4 }),
	bug = made(INDIGO, '<path d="M6 9L3 7M5.500 13.500H2M6.500 18L3.500 20M18 9l3-2M18.500 13.500H22M17.500 18l3 2M9.500 5L8 2.500M14.500 5L16 2.500" stroke="{d}" stroke-width="1.700" stroke-linecap="round"/><ellipse cx="12" cy="13" rx="6.700" ry="8.300" fill="{i}"/><path d="M12 13v8.300" stroke="{d}" stroke-width="1.300"/>', { 9.6, 14.4, 10.6 }),
	pencil = made(PINK, '<path d="M6.500 5.500h11V15L12 22 6.500 15z" fill="{i}"/><path d="M8.500 2h7a2 2 0 0 1 2 2v2.200h-11V4a2 2 0 0 1 2-2z" fill="{l}"/><path d="M10.200 19.700h3.600L12 22z" fill="#2a2024"/>', { 9.8, 14.2, 11 }),
	calendar = made(STEEL, '<rect x="3" y="4" width="18" height="17" rx="2.600" fill="{i}"/><path d="M3 9.200V6.600A2.600 2.600 0 0 1 5.600 4h12.800A2.600 2.600 0 0 1 21 6.600v2.600z" fill="{l}"/><path d="M8 2.200v3.400M16 2.200v3.400" stroke="{d}" stroke-width="1.900" stroke-linecap="round"/>', { 9, 15, 14.4 }),
	envelope = made(MAGENTA, '<rect x="2.300" y="4.800" width="19.400" height="15" rx="2.600" fill="{i}"/><path d="M3 6.500l9 6 9-6" fill="none" stroke="{l}" stroke-width="1.700" stroke-linejoin="round" stroke-linecap="round"/>', { 8.4, 15.6, 15.2 }),
	graph = made(INDIGO, '<rect x="2.800" y="2.800" width="18.400" height="18.400" rx="3" fill="{i}"/><path d="M7 18v-3M12 18v-4.600M17 18v-2" stroke="{l}" stroke-width="2.600" stroke-linecap="round"/>', { 9, 15, 8.6 }),
	calculator = made(TEAL, '<rect x="4.500" y="2" width="15" height="20" rx="2.600" fill="{i}"/><rect x="7" y="15.200" width="3" height="2" rx=".6" fill="{d}"/><rect x="10.900" y="15.200" width="3" height="2" rx=".6" fill="{d}"/><rect x="14.500" y="15.200" width="2.600" height="2" rx=".6" fill="{d}"/><rect x="6.700" y="4.400" width="10.600" height="7.600" rx="1.200" fill="{l}" opacity=".6"/>', { 9.8, 14.2, 8.2 }),
	receipt = made(TEAL, '<path d="M4.500 2.500h15v19l-2.500-1.800-2.500 1.800-2.500-1.800-2.500 1.800L7 19.700l-2.500 1.800z" fill="{i}"/><path d="M8 15.500h8" stroke="{d}" stroke-width="1.500" stroke-linecap="round"/>', { 9.3, 14.7, 9.6 }),
	folder = made(BLUE, '<path d="M2.500 6.500A2.500 2.500 0 0 1 5 4h4.200l2.300 2.700H19a2.500 2.500 0 0 1 2.500 2.500v8.300A2.500 2.500 0 0 1 19 20H5a2.500 2.500 0 0 1-2.500-2.500z" fill="{i}"/><path d="M2.500 9.600h19" stroke="{l}" stroke-width="1.300"/>', { 9, 15, 14 }),
}

local WORDS: { { string } } = {
	{ "talos", "briefcase" },
	{ "plan", "clipboard" },
	{ "build", "window" },
	{ "develop", "window" },
	{ "front", "window" },
	{ "back", "database" },
	{ "data", "database" },
	{ "crm", "database" },
	{ "review", "shield" },
	{ "check", "shield" },
	{ "secur", "shield" },
	{ "test", "gear" },
	{ "release", "rocket" },
	{ "launch", "rocket" },
	{ "deploy", "rocket" },
	{ "doc", "book" },
	{ "help", "book" },
	{ "research", "magnifier" },
	{ "scout", "binoculars" },
	{ "list", "binoculars" },
	{ "find", "binoculars" },
	{ "note", "pencil" },
	{ "writ", "pencil" },
	{ "edit", "pencil" },
	{ "mail", "envelope" },
	{ "repl", "envelope" },
	{ "chat", "bubble" },
	{ "social", "bubble" },
	{ "triage", "bell" },
	{ "follow", "bell" },
	{ "bug", "bug" },
	{ "pric", "tag" },
	{ "deal", "tag" },
	{ "demo", "calendar" },
	{ "event", "flag" },
	{ "account", "calculator" },
	{ "number", "calculator" },
	{ "invoice", "receipt" },
	{ "refund", "receipt" },
	{ "bill", "receipt" },
	{ "paper", "folder" },
	{ "audit", "key" },
	{ "access", "key" },
	{ "report", "graph" },
	{ "call", "phone" },
	{ "care", "heart" },
	{ "ops", "briefcase" },
}
local ORDER = { "briefcase", "gear", "book", "magnifier", "bubble", "tag", "flag", "key", "bell", "heart", "graph", "calculator", "folder", "phone", "calendar" }

local M = {}
local chosen: { [string]: string } = {}
local drawn: { [string]: string } = {}

local function pick(id: string): string
	local name = string.lower(id)
	for _, pair in WORDS do
		if string.find(name, pair[1], 1, true) then
			return pair[2]
		end
	end
	local seed = 7
	for i = 1, #id do
		seed = (seed * 31 + string.byte(id, i)) % 1000003
	end
	return ORDER[seed % #ORDER + 1]
end

function M.of(id: string): string
	chosen[id] = chosen[id] or pick(id)
	return chosen[id]
end

function M.ink(id: string): string
	return CHARACTERS[M.of(id)].ink
end

function M.svg(id: string): string
	local name = M.of(id)
	if not drawn[name] then
		local it = CHARACTERS[name]
		local eyes = ""
		for i = 1, 2 do
			eyes ..= string.format('<rect x="%.2f" y="%.2f" width="1.9" height="3.2" rx=".95" fill="#15151a"/>', it.eyes[i] - 0.95, it.eyes[3] - 1.6)
		end
		local body = string.gsub(it.draw, "{(%a)}", { i = it.ink, l = it.light, d = it.dark })
		drawn[name] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">{body}{eyes}</svg>`
	end
	return drawn[name]
end

return M
