--!strict

local Dialog = require("@ds/dialog").Dialog
local Dropdown = require("@ds/dropdown")
local Icon = require("@ds/icon")
local IconButton = require("@ds/icon_button").IconButton
local Text = require("@ds/text")
local locale = require("@ds/locale")
local faces = require("./faces")
local look = require("./look")
local parts = require("./parts")

local LIST, SIDE = 248, 284

return function(zeron: any, kit: any): any
	local Crew = kit.Crew
	local Chat = require("./chat")(zeron, Crew)
	local Panel = require("./agent_panel")(zeron, kit)

	return ui.component(function(props: {
		project: string,
		factories: () -> { any },
		cards: () -> { any },
		chosen: State<{ factory: string, role: string }>,
		wide: () -> boolean,
		tight: () -> boolean,
		now: () -> number,
		on_enter: (id: string) -> (),
		on_hire: (preset: any?) -> (),
		on_let_go: (factory: string, role: string) -> (),
		on_brain: (op: string, text: string, shelf: string) -> (),
		on_file: (file: any) -> (),
	}): Node
		local side = ui.use_state(if props.wide() then "card" else "")
		local leaving = ui.use_state(false)

		local people = ui.computed(function(): { any }
			local out = {}
			for i, made in props.factories() do
				for j, role in made.roles do
					local key = Crew.key({ project = props.project, factory = made.id, role = role.id })
					local talk = Crew.talks:get()[key]
					table.insert(out, { key = key, factory = made.id, home = made.title, role = role, at = if talk then talk.at else 0, order = i * 1000 + j })
				end
			end
			table.sort(out, function(a, b)
				return if a.at == b.at then a.order < b.order else a.at > b.at
			end)
			return out
		end)

		local function chosen(): any
			local now = props.chosen:get()
			for _, one in people:get() do
				if one.factory == now.factory and one.role.id == now.role then
					return one
				end
			end
			return nil
		end

		local function pick(factory: string, role: string)
			props.chosen:set({ factory = factory, role = role })
		end

		local function who(): any
			local now = chosen()
			return { project = props.project, factory = if now then now.factory else "", role = if now then now.role.id else "" }
		end

		ui.effect(function()
			local key = Crew.key(who())
			ui.after(0, function()
				Crew.watch(key)
			end)
		end)
		ui.effect(function()
			ui.on_cleanup(function()
				Crew.leave()
			end)
		end)

		local function task(factory: string, role: string): any
			local found = nil
			for _, card in props.cards() do
				if card.factory == factory and card.role == role then
					if card.lane == "needs_person" then
						return card
					elseif card.lane == "working" or card.lane == "checking" then
						found = card
					end
				end
			end
			return found
		end

		local function mood(one: any): string
			local now = task(one.factory, one.role.id)
			if Crew.status(one.key) == "asks" or (now and now.lane == "needs_person") then
				return "needs"
			end
			return if now or Crew.status(one.key) == "busy" then "working" else "still"
		end

		local function line(one: any): string
			local talk = Crew.talks:get()[one.key]
			if talk and talk.last ~= "" then
				return talk.last
			end
			local now = task(one.factory, one.role.id)
			return if now then now.title else one.role.does
		end

		local function agent(first: any): Node
			return parts.item {
				id = `factory-agent-{first.role.id}`,
				label = first.role.name,
				lead = faces.Face { id = first.role.id, size = 34, mood = function(): string
					return mood(first)
				end },
				on = function(): boolean
					local now = props.chosen:get()
					return now.factory == first.factory and now.role == first.role.id
				end,
				on_click = function()
					pick(first.factory, first.role.id)
				end,
				second = function(): string
					return line(first)
				end,
				trail = ui.column {
					shrink = 0,
					items = "end",
					gap = 5,
					Text { function(): string
						local at = first.at
						return if at > 0 then locale.ago_short(math.max(0, props.now() - at)) else ""
					end, style = "label", tone = "tertiary" },
					ui.show(function(): boolean
						local talk = Crew.talks:get()[first.key]
						return mood(first) == "needs" or (talk ~= nil and talk.seen == 0)
					end, function(): Node
						return look.dot("$warning", 7)
					end),
				},
			}
		end

		local function lead(): Node
			return ui.button(look.plain {
				id = "factory-agent-talos",
				label = "Talos",
				w_full = true,
				direction = "column",
				py = 14,
				gap = 3,
				items = "center",
				rounded = 14,
				border = 1,
				border_color = "$border.subtle",
				bg = function(): string
					return if props.chosen:get().role == "" then "$pressed" else "$surface.base"
				end,
				hover = { bg = "$hover" },
				on_click = function()
					pick("", "")
				end,
				faces.Face { id = "talos", size = 44, bare = true, mood = function(): string
					return if Crew.status(Crew.key({ project = props.project, factory = "", role = "" })) == "busy" then "working" else "still"
				end },
				ui.text { "Talos", literal = true, text_size = "$font.size.md", weight = 600 },
				Text { zeron.s("agents.lead"), style = "caption", tone = "secondary" },
			})
		end

		local function list(): Node
			local column: { [any]: any } = { w_full = true, p = "$space.2", gap = 2, lead(), ui.div { h = 6 }, parts.group(zeron.s("agents.factories")) }
			for _, made in props.factories() do
				table.insert(column, parts.item {
					label = made.title,
					lead = ui.div { w = 30, items = "center", display = "flex", justify = "center", color = "$text.secondary", Icon { name = "widget", size = 15 } },
					on = function(): boolean
						return false
					end,
					on_click = function()
						props.on_enter(made.id)
					end,
					trail = Text { tostring(#made.roles), style = "caption", tone = "tertiary", shrink = 0 },
				})
			end
			table.insert(column, ui.div { h = 6 })
			table.insert(column, parts.group(zeron.s("agents.agents"), IconButton { id = "factory-hire", icon = "plus", label = zeron.s("hire.title"), tone = "quiet", size = "sm", on_click = function()
				props.on_hire(nil)
			end }))
			table.insert(column, ui.each(people, agent, {
				key = function(one: any): string
					return one.key
				end,
				w_full = true,
				gap = 2,
			} :: any))
			return ui.column(column :: any)
		end

		local function narrow_list(): Node
			local value = ui.use_state(`{props.chosen:peek().factory}/{props.chosen:peek().role}` :: string?)
			return Dropdown {
				value = value,
				items = function(): { any }
					local out = { { value = "/", label = "Talos" } }
					for _, one in people:get() do
						table.insert(out, { value = `{one.factory}/{one.role.id}`, label = one.role.name, hint = one.home })
					end
					return out
				end,
				label = zeron.s("agents.agents"),
				tone = "ghost",
				search = zeron.s("find.hint"),
				on_choose = function(id: string)
					local factory, role = string.match(id, "^(.-)/(.*)$")
					pick(factory or "", role or "")
				end,
			}
		end

		local function talk(): Node
			return ui.presence(function(): any
				local now = chosen()
				return if now then { key = now.key } else { key = "" }
			end, function(): Node
				local now = chosen()
				local role = if now then now.role else nil
				local name = if role then role.name else "Talos"
				local key = Crew.key(who())
				return ui.column {
					w_full = true,
					h_full = true,
					ui.row {
						w_full = true,
						h = 54,
						shrink = 0,
						px = "$space.4",
						gap = "$space.2",
						items = "center",
						ui.show(props.tight, narrow_list, function(): Node
							return ui.row { gap = "$space.2", items = "center", faces.Face { id = if role then role.id else "talos", size = 24, bare = true }, ui.text { name, literal = true, text_size = 14, weight = 600 } }
						end),
						ui.div { grow = 1 },
						ui.show(function(): boolean
							local talked = Crew.talks:get()[key]
							return talked ~= nil and talked.chat ~= ""
						end, function(): Node
							return ui.row {
								gap = 2,
								IconButton { icon = "restart", label = zeron.s("chat.restart"), tone = "quiet", size = "sm", on_click = function()
									Crew.restart(key)
								end },
								IconButton { icon = "arrow-up-right", label = zeron.s("task.chat"), tone = "quiet", size = "sm", on_click = function()
									zeron.open({ session = Crew.talks:peek()[key].chat })
								end },
							}
						end),
					},
					Chat { who = who(), name = name, does = if role then role.does else zeron.s("agent.talos_does"), home = if now then zeron.s("agents.home", { factory = now.home }) else zeron.s("agents.lead") },
				}
			end, { w_full = true, h_full = true, mode = "wait", enter = { opacity = { 0, 1 }, duration = 140 }, exit = { opacity = 0, duration = 50 } })
		end

		local function panel(): Node
			return ui.presence(function(): any
				local now = chosen()
				return if side:get() == "" then nil else { side = side:get(), key = if now then now.key else "" }
			end, function(at: any): Node
				local now = chosen()
				return Panel.Body(at.side, {
					who = who(),
					role = if now then now.role else nil,
					task = function(): any
						return if now then task(now.factory, now.role.id) else nil
					end,
					on_close = function()
						side:set("")
					end,
					on_let_go = function()
						leaving:set(true)
					end,
					on_brain = props.on_brain,
					on_file = props.on_file,
				})
			end, { w_full = true, h_full = true, mode = "wait", enter = { opacity = { 0, 1 }, duration = 140 }, exit = { opacity = 0, duration = 50 } })
		end

		local function bar(): Node
			return ui.div { w = 1, h_full = true, shrink = 0, bg = "$border.subtle" }
		end

		return ui.row {
			id = "factory-agents",
			relative = true,
			w_full = true,
			h_full = true,
			ui.show(function(): boolean
				return not props.tight()
			end, function(): Node
				return ui.row { h_full = true, shrink = 0, ui.scroll { w = LIST, h_full = true, shrink = 0, list() }, bar() }
			end),
			ui.div { grow = 1, min_w = 0, h_full = true, talk() },
			ui.presence(function(): string
				if side:get() == "" then
					return ""
				end
				return if props.wide() then "beside" else "over"
			end, function(now: string): Node
				if now == "" then
					return ui.div { w = 0 }
				end
				local over = now == "over"
				return ui.row {
					h_full = true,
					shrink = 0,
					absolute = over,
					right = if over then 44 else nil,
					top = if over then 0 else nil,
					bottom = if over then 0 else nil,
					z = 4,
					bg = "$background",
					shadow = if over then "$shadow.lg" else nil,
					bar(),
					ui.div { w = SIDE, h_full = true, panel() },
				}
			end),
			bar(),
			Panel.Rail(side),
			Dialog {
				open = leaving,
				title = function(): string
					local now = chosen()
					return zeron.s("agent.let_go_title", { name = if now then now.role.name else "" })
				end,
				body = zeron.t("agent.let_go_body"),
				size = "sm",
				confirm = { label = zeron.t("agent.let_go"), on_click = function()
					local now = chosen()
					if now then
						props.on_let_go(now.factory, now.role.id)
					end
				end },
				cancel = zeron.t("new.cancel"),
			},
		}
	end)
end
