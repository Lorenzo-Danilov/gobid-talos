--!strict

local Dropdown = require("@ds/dropdown")
local EmptyState = require("@ds/empty_state")
local Icon = require("@ds/icon")
local IconButton = require("@ds/icon_button").IconButton
local Segmented = require("@ds/segmented")
local Text = require("@ds/text")
local locale = require("@ds/locale")
local motion = require("@ds/motion")
local faces = require("./faces")
local icons = require("./icons")
local look = require("./look")
local paper = require("./paper")
local parts = require("./parts")

local KINDS = { "document", "table", "image", "code", "file" }

return function(zeron: any, kit: any): any
	local Runner, Shelf = kit.Runner, kit.Shelf

	return ui.component(function(props: { project: string, name: (role: string) -> string, tight: () -> boolean, now: () -> number, on_file: (file: any) -> (), on_agent: (file: any) -> () }): Node
		local found = ui.use_state(nil :: { any }?)
		local kind = ui.use_state("" :: string?)
		local maker = ui.use_state("" :: string?)
		local view = ui.use_state("grid")
		local reads = 0

		ui.effect(function()
			local files = Shelf.of(props.project)
			reads += 1
			local mine = reads
			Shelf.read(props.project, files):after(function(answer: any)
				if mine ~= reads then
					return
				end
				local known: { [string]: any } = {}
				for _, file in files do
					known[file.path] = file
				end
				local out, seen = {}, {}
				for _, one in answer.files do
					local file = known[one.asked]
					if file and not seen[one.full] then
						seen[one.full] = true
						local whole = table.clone(one)
						whole.project, whole.factory, whole.role, whole.chat, whole.title = file.project, file.factory, file.role, file.chat, file.title
						table.insert(out, whole)
					end
				end
				table.sort(out, function(a, b)
					return if a.changed == b.changed then a.path < b.path else a.changed > b.changed
				end)
				found:set(out)
			end, Runner.warn)
		end)

		local shown = ui.computed(function(): { any }
			local out = {}
			for _, file in found:get() or {} do
				if (kind:get() == "" or file.kind == kind:get()) and (maker:get() == "" or file.role == maker:get()) then
					table.insert(out, file)
				end
			end
			return out
		end)

		local function kinds(): { any }
			local out = { { value = "", label = zeron.s("files.all") } }
			for _, one in KINDS do
				table.insert(out, { value = one, label = zeron.s(`files.kind_{one}`) })
			end
			return out
		end
		local function makers(): { any }
			local out, seen = { { value = "", label = zeron.s("files.anyone") } }, {} :: { [string]: boolean }
			for _, file in found:get() or {} do
				if file.role ~= "" and not seen[file.role] then
					seen[file.role] = true
					table.insert(out, { value = file.role, label = props.name(file.role) })
				end
			end
			return out
		end

		local function ending(file: any): string
			return string.upper(string.match(file.name, "%.([^.]+)$") or zeron.s("files.kind_file"))
		end
		local function age(file: any): () -> string
			return function(): string
				return locale.ago_short(math.max(0, props.now() - file.changed))
			end
		end
		local function face(file: any, size: number): Node
			return if file.role == "" then faces.Face { id = "talos", size = size, bare = true } else faces.Face { id = file.role, size = size, bare = true }
		end

		local function card(file: any): Node
			return ui.column {
				w_full = true,
				gap = 9,
				ui.button(look.plain {
					label = file.name,
					w_full = true,
					h = 148,
					rounded = 12,
					border = 1,
					border_color = "$border",
					bg = "$surface.base",
					overflow = "hidden",
					items = "start",
					justify = "start",
					hover = { border_color = "$text.tertiary", bg = "$surface.base" },
					on_click = function()
						props.on_file(file)
					end,
					ui.div { w_full = true, h_full = true, overflow = "hidden", paper.Small(file) },
				}),
				ui.row {
					w_full = true,
					gap = "$space.2",
					items = "center",
					face(file, 24),
					ui.column {
						grow = 1,
						min_w = 0,
						ui.text { file.name, literal = true, text_size = "$font.size.md", line_height = 17, weight = 600, truncate = true, w_full = true },
						Text { function(): string
							return `{ending(file)} · {age(file)()}`
						end, style = "caption", tone = "tertiary", truncate = true },
					},
					IconButton { icon = "chat-round-line", label = zeron.s("files.ask"), tone = "quiet", size = "sm", on_click = function()
						props.on_agent(file)
					end },
				},
			}
		end

		local function cell(text: any, width: number?, tone: string?): Node
			return ui.div { w = width, grow = if width then nil else 1, basis = if width then nil else 0, min_w = 0, shrink = if width then 0 else 1, Text { text, style = "caption", tone = (tone or "secondary") :: any, truncate = true } }
		end

		local function line(file: any): Node
			return ui.column {
				w_full = true,
				ui.button(look.plain {
					label = file.name,
					w_full = true,
					px = "$space.2",
					py = 9,
					gap = "$space.3",
					items = "center",
					justify = "start",
					rounded = 9,
					hover = { bg = "$hover" },
					on_click = function()
						props.on_file(file)
					end,
					ui.div { grow = 1.4, basis = 0, min_w = 0, ui.text { file.name, literal = true, text_size = "$font.size.md", weight = 600, truncate = true } },
					cell(ending(file), 56),
					ui.row { w = 150, shrink = 0, gap = 7, items = "center", face(file, 20), Text { if file.role == "" then "Talos" else props.name(file.role), style = "caption", truncate = true } },
					cell(if file.title ~= "" then file.title else zeron.s("files.from_chat")),
					cell(age(file), 60, "tertiary"),
				}),
				look.rule(),
			}
		end

		local function grid(): Node
			return ui.each(shown, card, {
				key = function(file: any): string
					return `{file.full}/{file.changed}`
				end,
				w_full = true,
				grid = true,
				cols = "repeat(auto-fill, minmax(210, 1fr))",
				gap_x = 16,
				gap_y = 22,
				enter = motion.transition({ opacity = { 0, 1 }, scale = { 0.97, 1 }, duration = 220, ease = "out(3)" }),
			} :: any)
		end

		local function list(): Node
			return ui.each(shown, line, {
				key = function(file: any): string
					return `{file.full}/{file.changed}`
				end,
				w_full = true,
			} :: any)
		end

		return ui.column {
			id = "factory-artifacts",
			w_full = true,
			h_full = true,
			parts.head(zeron.s("place.artifacts")),
			ui.row {
				w_full = true,
				px = "$space.4",
				pb = "$space.3",
				gap = "$space.2",
				items = "center",
				Dropdown { value = kind, items = kinds(), label = zeron.s("files.kind") },
				Dropdown { value = maker, items = makers, label = zeron.s("files.maker") },
				ui.div { grow = 1 },
				Segmented { value = view, label = zeron.s("files.view"), options = { { value = "grid", label = zeron.s("files.grid") }, { value = "list", label = zeron.s("files.list") } } },
			},
			ui.presence(function(): string
				if not found:get() then
					return "wait"
				end
				return if #shown:get() == 0 then "none" else view:get()
			end, function(now: string): Node
				if now == "wait" then
					return ui.div { h = 1 }
				elseif now == "none" then
					return EmptyState { art = ui.div { color = "$text.tertiary", icons { name = "shapes", size = 34 } }, title = zeron.t("files.none"), body = zeron.t("files.none_body"), fill = true }
				end
				return ui.scroll { w_full = true, h_full = true, ui.div { w_full = true, px = "$space.4", pb = "$space.5", if now == "grid" then grid() else list() } }
			end, { w_full = true, grow = 1, min_h = 0, mode = "wait", enter = { opacity = { 0, 1 }, duration = 140 }, exit = { opacity = 0, duration = 50 } }),
		}
	end)
end
