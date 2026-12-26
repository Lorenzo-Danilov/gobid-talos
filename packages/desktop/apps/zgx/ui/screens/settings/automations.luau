local ds = require("@ds")
local locale = require("@ds/locale")
local search = require("@app/screens/settings/search")
local data = require("@app/screens/settings/automations_data")
local form = require("@app/screens/settings/automation_form")
local words = require("@app/screens/settings/automation_words")

local M = {}

M.ID = "automations"
M.TITLE = "Automations"

search.index(M.ID, ui.t("settings.automations.title"), ui.t("settings.automations.terms"), {})

local deleting = ui.state("automations_deleting", nil :: any)
local delete_open = ui.state("automations_delete_open", false)

local TONES: { [string]: string } = { active = "success", stopped = "warning", expired = "neutral", done = "neutral" }
local NOTICE_TONES: { [string]: string } = { waiting = "info", asking = "info", done = "success", refused = "warning", unanswered = "warning", failed = "danger" }

local function name_of(s: any): string
	return if s.kind == "workflow" then locale.s("settings.automations.workflow", { name = s.text }) else (string.gsub(s.text, "%s+", " "))
end

local function icon_button(id: string, icon: string, key: string, name: () -> string, disabled: () -> boolean, on_click: () -> ()): Node
	return ds.IconButton {
		id = id,
		icon = icon :: any,
		size = "sm",
		label = function(): string
			return locale.s(key, { name = name() })
		end,
		disabled = disabled,
		on_click = on_click,
	}
end

local function row(chat: State<data.Chat>, entry: State<any>): Node
	local id = entry:peek().id
	local function name(): string
		return name_of(entry:get())
	end
	local function busy(): boolean
		return data.busy(chat:get().instance)
	end
	local function ask(params: { [string]: any })
		data.ask(chat:peek(), params)
	end
	return ui.div {
		id = `automation-{id}`,
		role = "group",
		label = name,
		w_full = true,
		ds.Settings.Row {
			label = name,
			truncate = true,
			badge = ds.Badge {
				function(): string
					return locale.s(`settings.automations.status.{entry:get().status}`)
				end,
				size = "sm",
				color = function(): string
					local tone = TONES[entry:get().status] or "neutral"
					return if tone == "neutral" then "$text.tertiary" else `$zeron.tone.{tone}.ink`
				end :: any,
			},
			byline = function(): string
				local s = entry:get()
				return `{words.when(s)} · {words.next(s)}`
			end,
			detail = function(): string
				return words.last(entry:get())
			end,
			control = ui.row {
				gap = "$space.1",
				items = "center",
				shrink = 0,
				ui.show(function(): boolean
					return entry:get().retry ~= nil
				end, icon_button(`automation-retry-{id}`, "restart", "settings.automations.retry", name, busy, function()
					ask({ action = "retry", id = entry:peek().retry })
				end)),
				ui.show(function(): boolean
					return entry:get().status == "stopped"
				end, icon_button(`automation-renew-{id}`, "refresh", "settings.automations.renew", name, busy, function()
					ask({ action = "update", id = id })
				end)),
				ui.show(function(): boolean
					local status = entry:get().status
					return status == "active" or status == "stopped"
				end, icon_button(`automation-edit-{id}`, "pen", "settings.automations.edit", name, busy, function()
					form.show(chat:peek(), entry:peek())
				end)),
				icon_button(`automation-delete-{id}`, "trash-bin-minimalistic", "settings.automations.delete", name, busy, function()
					ui.batch(function()
						deleting:set({ chat = chat:peek(), id = id, name = name_of(entry:peek()) })
						delete_open:set(true)
					end)
				end),
			},
		},
	}
end

local function notice(chat: State<data.Chat>): Node
	return ui.presence(function(): string
		local state = data.notice(chat:get())
		return state or ""
	end, function(state: string): Node
		if state == "" then
			return ui.div {}
		end
		local waiting = state == "waiting" or state == "asking"
		return ds.Callout {
			tone = (NOTICE_TONES[state] or "info") :: any,
			title = ui.t(`settings.automations.request.{state}`) :: any,
			body = function(): string
				local _, err = data.notice(chat:get())
				return if state == "failed" and err then err else locale.s(`settings.automations.request.{state}_body`)
			end,
			on_dismiss = if waiting
				then nil
				else function()
					data.dismiss(chat:peek())
				end,
		}
	end, { w_full = true })
end

local function section(chat: State<data.Chat>): Node
	local list = ui.computed(function(): { any }
		return chat:get().schedules
	end)
	local function is(state: string): () -> boolean
		return function(): boolean
			return chat:get().state == state
		end
	end
	return ui.column {
		id = `automations-chat-{chat:peek().id}`,
		role = "group",
		label = function(): string
			return chat:get().title
		end,
		w_full = true,
		gap = "$space.2",
		ui.row {
			w_full = true,
			px = ds.Settings.inset(),
			gap = "$space.2",
			items = "center",
			ui.text {
				function(): string
					return `{chat:get().title} · {chat:get().folder}`
				end,
				literal = true,
				heading = 2,
				grow = 1,
				min_w = 0,
				truncate = true,
				text_size = "$font.size.md",
				weight = "$font.weight.medium",
				color = "$text.primary",
			},
			ui.show(is("ready"), ds.Button {
				ui.t("settings.automations.new") :: any,
				id = `automations-new-{chat:peek().id}`,
				tone = "secondary",
				size = "sm",
				disabled = function(): boolean
					return data.busy(chat:get().instance)
				end,
				on_click = function()
					form.show(chat:peek())
				end,
			}),
		},
		notice(chat),
		ui.show(is("old"), ds.Callout { tone = "neutral", title = ui.t("settings.automations.old.title") :: any, body = ui.t("settings.automations.old.body") :: any }),
		ui.show(is("failed"), ds.Callout {
			tone = "warning",
			title = ui.t("settings.automations.unread") :: any,
			body = function(): string
				return chat:get().error or ""
			end,
		}),
		ui.show(function(): boolean
			return chat:get().state == "ready" and #list:get() == 0
		end, ds.Settings.Group {
			ds.Settings.Row { label = ui.t("settings.automations.none") :: any, description = ui.t("settings.automations.none_hint") :: any },
		}),
		ui.show(function(): boolean
			return #list:get() > 0
		end, ds.Settings.Group {
			ui.each(list, function(_s: any, i: any, entry: State<any>): Node
				return ui.column {
					w_full = true,
					ui.show(function(): boolean
						local top = list:get()[1]
						return top ~= nil and top.id ~= entry:get().id
					end, function(): Node
						return ds.Settings.Rule()
					end),
					row(chat, entry),
				}
			end, {
				key = function(s: any): string
					return s.id
				end,
				w_full = true,
			}),
		}),
	}
end

local function delete_dialog(): Node
	return ds.Dialog {
		open = delete_open,
		title = ui.t("settings.automations.delete_title") :: any,
		body = function(): string
			local it = deleting:get()
			return locale.s("settings.automations.delete_body", { name = if it then it.name else "" })
		end,
		tone = "danger",
		size = "sm",
		confirm = {
			label = ui.t("common.delete") :: any,
			on_click = function()
				local it = deleting:peek()
				if it then
					data.ask(it.chat, { action = "cancel", id = it.id })
				end
			end,
		},
	}
end

local Page = ui.component(function(): Node
	data.refresh()
	ui.every(data.POLL_MS, function(): boolean
		data.refresh()
		return true
	end)
	return ds.Settings.Page {
		title = ui.t("settings.automations.title") :: any,
		description = ui.t("settings.automations.description") :: any,
		ui.show(function(): boolean
			return data.loaded:get() and #data.chats:get() == 0
		end, ui.div {
			id = "automations-empty",
			w_full = true,
			ds.EmptyState { icon = "calendar", title = ui.t("settings.automations.empty.title") :: any, body = ui.t("settings.automations.empty.body") :: any },
		}),
		ui.each(data.chats, function(_c: any, _i: number, chat: State<data.Chat>): Node
			return section(chat)
		end, {
			key = function(c: data.Chat): string
				return c.id
			end,
			w_full = true,
			gap = "$space.6",
		}),
		form.Dialog(),
		delete_dialog(),
	}
end)

function M.view(): Node
	return Page({})
end

return M
