--!strict

local Dialog = require("@ds/dialog").Dialog
local Tabs = require("@ds/tabs")
local Text = require("@ds/text")
local TextField = require("@ds/text_field")
local TextArea = require("@ds/text_area")

export type Asked = { factory: string, workflow: string, title: string, brief: string }

return function(zeron: any): any
	return ui.component(function(props: { open: State<boolean>, factories: () -> { any }, chosen: () -> string?, on_create: (asked: Asked) -> () }): Node
		local title = ui.use_state("")
		local brief = ui.use_state("")
		local factory = ui.use_state("")
		local workflow = ui.use_state("")

		local function made(): any
			local all = props.factories()
			for _, found in all do
				if found.id == factory:get() then
					return found
				end
			end
			return all[1]
		end

		local function flow(): any
			local owner = made()
			for _, found in if owner then owner.workflows else {} do
				if found.id == workflow:get() then
					return found
				end
			end
			return if owner then owner.workflows[1] else nil
		end

		ui.effect(function()
			if props.open:get() then
				factory:set(props.chosen() or factory:peek())
			end
		end)
		ui.effect(function()
			local now = flow()
			workflow:set(if now then now.id else "")
		end)

		local function options(list: { any }, name: string): { any }
			local out = {}
			for _, found in list do
				table.insert(out, { value = found.id, label = found[name] })
			end
			return out
		end

		return Dialog {
			open = props.open,
			title = zeron.t("new.title"),
			size = "md",
			confirm = {
				label = zeron.t("new.create"),
				disabled = function(): boolean
					return workflow:get() == "" or string.match(title:get(), "%S") == nil
				end,
				on_click = function()
					props.on_create({ factory = made().id, workflow = workflow:peek(), title = title:peek(), brief = brief:peek() })
					title:set("")
					brief:set("")
				end,
			},
			cancel = zeron.t("new.cancel"),
			build = function(): Node
				return ui.column {
					w_full = true,
					gap = "$space.4",
					TextField { value = title, label = zeron.t("new.name"), name = zeron.s("new.name"), placeholder = zeron.s("new.name_hint"), autofocus = true, w_full = true },
					TextArea { value = brief, label = zeron.t("new.brief"), name = zeron.s("new.brief"), placeholder = zeron.s("new.brief_hint"), rows = 4, max_rows = 10, w_full = true },
					if #props.factories() > 1
						then ui.scroll_x { w_full = true, h = 30, Tabs { value = factory, options = options(props.factories(), "title"), look = "pill", label = zeron.s("new.factory") } }
						else nil,
					ui.presence(function(): string
						return factory:get()
					end, function(): Node
						local owner = made()
						return ui.scroll_x { w_full = true, h = 30, Tabs { value = workflow, options = options(if owner then owner.workflows else {}, "name"), look = "pill", label = zeron.s("workflows") } }
					end, { w_full = true, mode = "wait" }),
					Text { function(): string
						local now = flow()
						return if now then now.does else ""
					end, style = "caption", tone = "tertiary", wrap = true },
				}
			end,
		}
	end)
end
