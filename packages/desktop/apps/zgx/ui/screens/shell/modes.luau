local ds = require("@ds")
local route = require("@app/screens/shell/route")
local sessions = require("@account/sessions")
local view = require("@app/screens/shell/view")

export type Mode = "chat" | "factory"

local PLUGIN, PAGE = "software-factory", "factory"

local M = {}

local GAP = 8
local width = ui.state("shell_mode_width", 0)

local last = ui.state("shell_mode_last_chat", nil :: any)
local folded = ui.persist("shell_mode_folded_sidebar", false)

local function is_factory(at: any): boolean
	return at.name == "plugin" and at.plugin == PLUGIN and at.page == PAGE
end

function M.is_page(page: any): boolean
	return page.plugin == PLUGIN and page.id == PAGE
end

function M.available(): boolean
	for _, page in (ui.shared("plugins.pages", {} :: { any }):get() or {}) :: { any } do
		if M.is_page(page) then
			return true
		end
	end
	return false
end

function M.room(): number
	return if M.available() and width:get() > 0 then width:get() + GAP else 0
end

function M.left(): number
	local button = (ui.theme.get("zeron.icon_button.md") :: number?) or 24
	return ds.TitleBar.last_control_end() + GAP + button + GAP
end

function M.now(): Mode
	return if is_factory(route.chat:get()) then "factory" else "chat"
end

local function known(id: string?): boolean
	for _, chat in sessions.now:peek().chats do
		if chat.id == id then
			return true
		end
	end
	return false
end

function M.choose(mode: Mode)
	local at = route.current:peek()
	if mode == "factory" then
		if not is_factory(at) then
			route.plugin_page(PLUGIN, PAGE)
		end
		return
	end
	if at.name ~= "settings" and not is_factory(at) then
		return
	end
	local before = last:peek()
	if before and before.name == "session" and known(before.session) then
		route.open_session(before.session)
	elseif before and before.name == "plugin" then
		route.plugin_page(before.plugin, before.page)
	else
		route.new_chat()
	end
end

M.value = {
	get = function(_: any): Mode
		return M.now()
	end,
	peek = function(_: any): Mode
		return if is_factory(route.chat:peek()) then "factory" else "chat"
	end,
	set = function(_: any, mode: Mode)
		M.choose(mode)
	end,
}

function M.Switch(): Node
	return ui.show(
		M.available,
		ui.div {
			shrink = 0,
			pointer_events = "auto",
			on_resize = function(size)
				if math.abs(width:peek() - size.w) >= 0.5 then
					width:set(size.w)
				end
			end,
			ds.Segmented {
				id = "titlebar-mode",
				label = ui.t("shell.title_bar.mode"),
				value = M.value :: any,
				options = {
					{ value = "chat", label = ui.t("shell.title_bar.mode_chat") :: any },
					{ value = "factory", label = ui.t("shell.title_bar.mode_factory") :: any },
				},
			},
		}
	)
end

ui.effect(function()
	local at = route.current:get()
	if at.name ~= "settings" and not is_factory(at) then
		last:set({ name = at.name, session = at.session, plugin = at.plugin, page = at.page })
	end
end)

ui.effect(function()
	local inside = is_factory(route.current:get())
	if inside and not folded:peek() and not view.collapsed:peek() then
		folded:set(true)
		view.collapsed:set(true)
	elseif not inside and folded:peek() then
		folded:set(false)
		view.collapsed:set(false)
	end
end)

return M
