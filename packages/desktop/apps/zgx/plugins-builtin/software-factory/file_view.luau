--!strict

local Text = require("@ds/text")
local IconButton = require("@ds/icon_button").IconButton
local markdown = require("@ds/markdown")
local faces = require("./faces")
local paper = require("./paper")
local parts = require("./parts")

return function(zeron: any, kit: any): any
	local Runner = kit.Runner

	return ui.component(function(props: { file: any, name: (role: string) -> string, on_close: () -> (), on_agent: (file: any) -> () }): Node
		local file = props.file
		local text = ui.use_state(nil :: string?)
		local cut = ui.use_state(false)
		local why = ui.use_state(nil :: string?)
		local readable = file.kind ~= "image" and file.kind ~= "file"
		ui.effect(function()
			if not readable then
				return
			end
			Runner.ask({ op = "file", path = Runner.path(file.project), file = file.path }):after(function(answer: any)
				cut:set(answer.cut)
				text:set(answer.text)
			end, function(error: any)
				why:set(tostring(error))
			end)
		end)
		local function body(): Node
			if file.kind == "image" then
				return ui.image { src = file.full, w_full = true, h = 480, fit = "contain", label = file.name }
			elseif not readable then
				return Text { zeron.t("files.no_view"), style = "body", tone = "secondary" }
			end
			return ui.presence(function(): any
				return why:get() or text:get()
			end, function(now: string): Node
				if why:peek() then
					return Text { now, style = "body", tone = "secondary", wrap = true }
				elseif file.kind == "table" then
					return paper.Table(now)
				elseif file.kind == "document" then
					return markdown { text = now }
				end
				return paper.Code(now)
			end, { w_full = true })
		end
		return ui.column {
			id = "factory-file",
			w_full = true,
			h_full = true,
			bg = "$background",
			ui.row {
				w_full = true,
				h = 54,
				shrink = 0,
				px = "$space.4",
				gap = "$space.3",
				items = "center",
				IconButton { icon = "arrow-left", label = zeron.s("files.back"), tone = "quiet", size = "sm", on_click = props.on_close },
				ui.column { grow = 1, min_w = 0, ui.text { file.name, literal = true, text_size = 14, weight = 600, truncate = true }, Text { file.path, style = "caption", tone = "tertiary", truncate = true } },
				if file.role ~= "" then faces.Face { id = file.role, size = 22, bare = true } else nil,
				if file.role ~= "" then Text { props.name(file.role), style = "caption", tone = "secondary" } else nil,
				parts.press { label = zeron.s("files.ask"), icon = "chat-round-line", on_click = function()
					props.on_agent(file)
				end },
			},
			ui.scroll {
				w_full = true,
				grow = 1,
				min_h = 0,
				ui.column {
					w_full = true,
					items = "center",
					ui.column {
						w_full = true,
						max_w = 820,
						px = "$space.5",
						pb = "$space.5",
						gap = "$space.3",
						body(),
						ui.show(cut, function(): Node
							return Text { zeron.t("files.cut"), style = "caption", tone = "tertiary" }
						end),
					},
				},
			},
		}
	end)
end
