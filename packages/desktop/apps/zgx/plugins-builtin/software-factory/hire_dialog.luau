--!strict

local Dialog = require("@ds/dialog").Dialog
local Dropdown = require("@ds/dropdown")
local Switch = require("@ds/switch")
local Text = require("@ds/text")
local TextArea = require("@ds/text_area")
local TextField = require("@ds/text_field")
local faces = require("./faces")
local look = require("./look")
local parts = require("./parts")

local IDEAS = { "numbers", "customers", "words" }

return function(zeron: any): any
	return ui.component(function(props: { open: State<boolean>, preset: State<any>, factories: () -> { any }, home: () -> string, on_hire: (factory: string, agent: any, done: () -> (), fail: (why: string) -> ()) -> () }): Node
		local name = ui.use_state("")
		local does = ui.use_state("")
		local never = ui.use_state("")
		local guide = ui.use_state("")
		local edits = ui.use_state(true)
		local factory = ui.use_state("main" :: string?)
		local why = ui.use_state(nil :: string?)

		local function fill(from: any)
			name:set(from.name or "")
			does:set(from.does or "")
			never:set(from.never or "")
			guide:set(from.guide or "")
			edits:set(from.edits ~= false)
		end
		ui.effect(function()
			if props.open:get() then
				ui.batch(function()
					fill(props.preset:peek() or {})
					why:set(nil)
					factory:set(props.home())
				end)
			end
		end)

		local function ideas(): Node
			local row: { [any]: any } = { w_full = true, gap = "$space.2", flex_wrap = true, items = "center", Text { zeron.s("hire.ideas"), style = "caption", tone = "tertiary" } }
			for _, idea in IDEAS do
				table.insert(row, ui.button(look.plain {
					label = zeron.s(`hire.{idea}_name`),
					h = 26,
					px = 10,
					items = "center",
					rounded = "$radius.full",
					border = 1,
					border_color = "$border",
					hover = { bg = "$hover" },
					on_click = function()
						fill({ name = zeron.s(`hire.{idea}_name`), does = zeron.s(`hire.{idea}_does`), never = zeron.s(`hire.{idea}_never`) })
					end,
					ui.text { zeron.s(`hire.{idea}_name`), literal = true, text_size = "$font.size.sm" },
				}))
			end
			return ui.row(row :: any)
		end

		return Dialog {
			open = props.open,
			title = zeron.t("hire.title"),
			size = "md",
			confirm = {
				label = zeron.t("hire.hire"),
				keep_open = true,
				disabled = function(): boolean
					return not (string.match(name:get(), "%S") and string.match(does:get(), "%S"))
				end,
				on_click = function()
					why:set(nil)
					props.on_hire(factory:peek() or "main", { name = name:peek(), does = does:peek(), never = never:peek(), guide = guide:peek(), edits = edits:peek() }, function()
						props.open:set(false)
					end, function(text: string)
						why:set(text)
					end)
				end,
			},
			cancel = zeron.t("hire.later"),
			build = function(): Node
				local homes = {}
				for _, made in props.factories() do
					table.insert(homes, { value = made.id, label = made.title })
				end
				return ui.column {
					w_full = true,
					gap = "$space.4",
					ideas(),
					ui.row {
						w_full = true,
						gap = "$space.3",
						items = "end",
						ui.presence(function(): string
							return name:get()
						end, function(now: string): Node
							return faces.Face { id = if now == "" then "agent" else string.lower(now), size = 44, bare = true }
						end, { mode = "wait" }),
						ui.div { grow = 1, min_w = 0, TextField { value = name, label = zeron.t("hire.name"), name = zeron.s("hire.name"), placeholder = zeron.s("hire.name_hint"), w_full = true } },
					},
					ui.row { w_full = true, gap = "$space.3", items = "center", Text { zeron.s("new.factory"), style = "body", grow = 1 }, Dropdown { value = factory, items = homes, label = zeron.s("new.factory"), icon = "widget" } },
					TextField { value = does, label = zeron.t("hire.does"), name = zeron.s("hire.does"), placeholder = zeron.s("hire.does_hint"), w_full = true },
					TextField { value = never, label = zeron.t("hire.never"), name = zeron.s("hire.never"), placeholder = zeron.s("hire.never_hint"), w_full = true },
					TextArea { value = guide, label = zeron.t("hire.guide"), name = zeron.s("hire.guide"), placeholder = zeron.s("hire.guide_hint"), rows = 3, max_rows = 8, w_full = true },
					ui.row { w_full = true, gap = "$space.3", items = "center", ui.column { grow = 1, min_w = 0, Text { zeron.s("hire.edits"), style = "body" }, Text { zeron.s("hire.edits_about"), style = "caption", tone = "tertiary", wrap = true } }, Switch { value = edits, label = zeron.s("hire.edits") } },
					ui.show(function(): boolean
						return why:get() ~= nil
					end, function(): Node
						return Text { function(): string
							return why:get() or ""
						end, style = "caption", tone = "danger", wrap = true }
					end),
				}
			end,
		}
	end)
end
