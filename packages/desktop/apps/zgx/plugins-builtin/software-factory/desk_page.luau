--!strict

local Dropdown = require("@ds/dropdown")
local Icon = require("@ds/icon")
local Switch = require("@ds/switch")
local Text = require("@ds/text")
local TextArea = require("@ds/text_area")
local icons = require("./icons")
local look = require("./look")
local parts = require("./parts")

local ISSUES = "https://github.com/VascendTechnologies/vascend-talos/issues/new"
local MOST = 4000
local TITLE = 70
local AT_ONCE = { "0", "1", "2", "3", "5", "8" }

local function encoded(text: string): string
	return string.gsub(text, "[^%w%-_%.~]", function(mark: string): string
		return string.format("%%%02X", string.byte(mark))
	end)
end

local function cut(text: string, most: number): string
	local stop = utf8.offset(text, most + 1)
	return if stop then string.sub(text, 1, stop - 1) else text
end

return function(zeron: any, kit: any): any
	local Rules = kit.Runner.rules

	local function row(title: string, about: any, control: Node?): Node
		return ui.row { w_full = true, py = 13, gap = "$space.4", items = "center", ui.column { grow = 1, min_w = 0, gap = 2, Text { title, style = "body", weight = 500 }, Text { about, style = "caption", tone = "secondary", wrap = true } }, control }
	end

	local function group(title: string, ...: Node): Node
		local card: { [any]: any } = {}
		for i, node in { ... } do
			if i > 1 then
				table.insert(card, look.rule())
			end
			table.insert(card, node)
		end
		return ui.column { w_full = true, gap = "$space.2", Text { title, style = "caption", tone = "tertiary", weight = 500 }, parts.card(card) }
	end

	local function rule(key: string, props: any): Node
		local on = ui.use_state((Rules.get() :: any)[key] == true)
		return row(zeron.s(`settings.{key}`), zeron.s(`settings.{key}_about`), Switch { value = on, label = zeron.s(`settings.{key}`), on_change = function(now: boolean)
			Rules.set(key, now)
			props.on_rules()
		end })
	end

	local Settings = ui.component(function(props: any): Node
		local most = ui.use_state(Rules.get().most :: string?)
		local items = {}
		for _, n in AT_ONCE do
			table.insert(items, { value = n, label = if n == "0" then zeron.s("settings.no_limit") else n })
		end
		return ui.column {
			w_full = true,
			gap = "$space.5",
			group(
				zeron.s("settings.work"),
				rule("hold", props),
				row(zeron.s("settings.most"), zeron.s("settings.most_about"), Dropdown { value = most, items = items, label = zeron.s("settings.most"), on_choose = function(n: string)
					Rules.set("most", n)
					props.on_rules()
				end }),
				rule("tell", props)
			),
			group(
				zeron.s("new.factory"),
				row(zeron.s("settings.folder"), props.folder, nil),
				row(zeron.s("refresh"), zeron.s("settings.refresh_about"), parts.press { id = "factory-refresh", label = zeron.s("settings.read"), icon = "refresh", on_click = props.on_refresh })
			),
			group(zeron.s("settings.app"), row(zeron.s("settings.models"), zeron.s("settings.models_about"), parts.press { label = zeron.s("market.open"), icon = "settings", on_click = function()
				zeron.open({ settings = "general" })
			end })),
		}
	end)

	local Report = ui.component(function(_props: any): Node
		local text = ui.use_state("")
		return ui.column {
			w_full = true,
			gap = "$space.4",
			TextArea { value = text, label = zeron.t("report.what"), name = zeron.s("report.what"), placeholder = zeron.s("report.hint"), rows = 7, max_rows = 16, w_full = true },
			Text { zeron.t("report.public"), style = "caption", tone = "secondary", wrap = true },
			ui.row { parts.press { label = zeron.s("report.open"), icon = "arrow-up-right", tone = "primary", size = "md", disabled = function(): boolean
				return string.match(text:get(), "%S") == nil
			end, on_click = function()
				local said = cut(text:peek(), MOST)
				local first = cut(string.match(said, "[^\n]*%S[^\n]*") or said, TITLE)
				zeron.open_url(`{ISSUES}?title={encoded(`Software Factory: {first}`)}&body={encoded(said)}`)
			end } },
		}
	end)

	local PAGES: { [string]: any } = { settings = Settings, report = Report }

	return function(which: string, props: any): Node
		return ui.row {
			id = `factory-{which}`,
			w_full = true,
			h_full = true,
			ui.column {
				w = 200,
				h_full = true,
				shrink = 0,
				p = "$space.2",
				gap = 2,
				parts.group(zeron.s("title")),
				parts.item { label = zeron.s("place.settings"), lead = ui.div { color = "$text.secondary", Icon { name = "settings", size = 15 } }, on = function(): boolean
					return which == "settings"
				end, on_click = function()
					props.on_go("settings")
				end },
				parts.item { label = zeron.s("place.report"), lead = ui.div { color = "$text.secondary", icons { name = "bug", size = 15 } }, on = function(): boolean
					return which == "report"
				end, on_click = function()
					props.on_go("report")
				end },
			},
			ui.div { w = 1, h_full = true, shrink = 0, bg = "$border.subtle" },
			ui.scroll {
				grow = 1,
				min_w = 0,
				h_full = true,
				ui.column { w_full = true, items = "center", ui.column { w_full = true, max_w = 640, px = "$space.5", py = 34, gap = "$space.5", ui.text { zeron.s(`place.{which}`), literal = true, text_size = 24, line_height = 32, weight = 600, letter_spacing = -0.5 }, PAGES[which](props) } },
			},
		}
	end
end
