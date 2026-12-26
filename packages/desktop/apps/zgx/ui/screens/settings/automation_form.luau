local ds = require("@ds")
local locale = require("@ds/locale")
local data = require("@app/screens/settings/automations_data")
local words = require("@app/screens/settings/automation_words")

local M = {}

local open = ui.state("automation_form_open", false)
local target = ui.state("automation_form_chat", nil :: any)
local editing = ui.state("automation_form_editing", nil :: any)
local what = ui.state("automation_form_what", "")
local prompt = ui.state("automation_form_prompt", "")
local kind = ui.state("automation_form_kind", "daily")
local amount = ui.state("automation_form_amount", "30")
local unit = ui.state("automation_form_unit", 60)
local time = ui.state("automation_form_time", "09:00")
local date = ui.state("automation_form_date", "")
local cron = ui.state("automation_form_cron", "")
local inputs: { [string]: State<string> } = {}
local first: words.Fields = words.fields(nil)

local function fields(): words.Fields
	return { kind = kind:get() :: any, amount = amount:get(), unit = unit:get(), time = time:get(), date = date:get(), cron = cron:get() }
end

local function workflow(): any
	local chat = target:get()
	for _, w in (if chat then chat.workflows else {}) do
		if w.name == what:get() then
			return w
		end
	end
	return nil
end

local function input_of(name: string): State<string>
	local key = `{what:peek()}:{name}`
	if not inputs[key] then
		inputs[key] = ui.state(`automation_form_input:{key}`, "")
	end
	return inputs[key]
end

local function moved(now: words.Fields): boolean
	for name, value in now :: any do
		if (first :: any)[name] ~= value then
			return true
		end
	end
	return false
end

local function text(): string
	return string.match(prompt:get(), "^%s*(.-)%s*$") or ""
end

local function request(): { [string]: any }?
	local now = fields()
	local timing: any = words.timing(now, os.time())
	local old = editing:get()
	if old then
		local out: { [string]: any } = { action = "update", id = old.id }
		if moved(now) then
			if not timing then
				return nil
			end
			for key, value in timing do
				out[key] = value
			end
		end
		if old.kind == "prompt" then
			if text() == "" then
				return nil
			elseif text() ~= old.text then
				out.prompt = text()
			end
		end
		return if out.prompt or moved(now) then out else nil
	end
	if not timing then
		return nil
	end
	local out: { [string]: any } = table.clone(timing)
	out.action = "create"
	local chosen = workflow()
	if not chosen then
		if text() == "" then
			return nil
		end
		out.prompt = text()
		return out
	end
	out.workflow = chosen.name
	local given: { [string]: string } = {}
	for _, input in chosen.inputs or {} do
		local value = input_of(input.name):get()
		if value ~= "" then
			given[input.name] = value
		elseif input.required then
			return nil
		end
	end
	if next(given) then
		out.inputs = given
	end
	return out
end

function M.show(chat: any, schedule: any?)
	first = words.fields(schedule)
	ui.batch(function()
		target:set(chat)
		editing:set(schedule)
		what:set("")
		prompt:set(if schedule and schedule.kind == "prompt" then schedule.text else "")
		kind:set(first.kind)
		amount:set(first.amount)
		unit:set(first.unit)
		time:set(first.time)
		date:set(first.date)
		cron:set(first.cron)
		open:set(true)
	end)
end

local function is(...: string): () -> boolean
	local wanted = { ... }
	return function(): boolean
		return table.find(wanted, kind:get()) ~= nil
	end
end

local function options(prefix: string, values: { any }, names: { string }): () -> { any }
	return function(): { any }
		local out = {}
		for i, value in values do
			table.insert(out, { value = value, label = locale.s(`{prefix}.{names[i]}`) })
		end
		return out
	end
end

local KINDS = { "interval", "daily", "weekdays", "once", "cron" }

local function body(): Node
	return ui.column {
		id = "automation-form",
		w_full = true,
		gap = "$space.4",
		ui.show(function(): boolean
			local chat = target:get()
			return editing:get() == nil and chat ~= nil and #chat.workflows > 0
		end, ds.Select {
			value = what,
			label = ui.t("settings.automations.form.what") :: any,
			w_full = true,
			options = function(): { any }
				local out = { { value = "", label = locale.s("settings.automations.form.prompt_kind") } }
				local chat = target:get()
				for _, w in (if chat then chat.workflows else {}) do
					table.insert(out, { value = w.name, label = locale.s("settings.automations.workflow", { name = w.name }) })
				end
				return out
			end,
		}),
		ui.show(function(): boolean
			local old = editing:get()
			return if old then old.kind == "prompt" else what:get() == ""
		end, ds.TextArea {
			value = prompt,
			label = ui.t("settings.automations.form.prompt") :: any,
			placeholder = ui.t("settings.automations.form.prompt_hint") :: any,
			rows = 3,
			max_rows = 8,
			w_full = true,
		}),
		ui.presence(function(): string
			return if editing:get() then "" else what:get()
		end, function(name: string): Node
			local out: { any } = { w_full = true, gap = "$space.3" }
			local chosen = if name ~= "" then workflow() else nil
			for _, input in (if chosen then chosen.inputs or {} else {}) do
				table.insert(out, ds.TextField {
					value = input_of(input.name),
					label = if input.description then `{input.name} · {input.description}` else input.name,
					placeholder = input.default or "",
					w_full = true,
				})
			end
			return ui.column(out :: any)
		end, { w_full = true }),
		ds.Select {
			value = kind,
			label = ui.t("settings.automations.form.when") :: any,
			w_full = true,
			options = options("settings.automations.form.kind", KINDS, KINDS),
		},
		ui.show(is("interval"), ui.row {
			w_full = true,
			gap = "$space.2",
			items = "end",
			ds.TextField { value = amount, label = ui.t("settings.automations.form.amount") :: any, inputmode = "numeric", grow = 1 },
			ds.Select {
				value = unit,
				name = ui.t("settings.automations.form.unit") :: any,
				w = 140,
				options = options("settings.automations.form.units", { 1, 60, 3600, 86400 }, { "seconds", "minutes", "hours", "days" }),
			},
		}),
		ui.show(is("once"), ds.TextField { value = date, label = ui.t("settings.automations.form.date") :: any, placeholder = "2026-12-31", w_full = true }),
		ui.show(is("daily", "weekdays", "once"), ds.TextField { value = time, label = ui.t("settings.automations.form.time") :: any, placeholder = "09:00", w_full = true }),
		ui.show(is("cron"), ds.TextField {
			value = cron,
			label = ui.t("settings.automations.form.cron") :: any,
			hint = ui.t("settings.automations.form.cron_hint") :: any,
			w_full = true,
		}),
		ui.text {
			function(): string
				local timing = words.timing(fields(), os.time())
				if not timing then
					return locale.s("settings.automations.form.invalid")
				end
				return locale.s("settings.automations.form.confirm_there")
			end,
			id = "automation-form-note",
			literal = true,
			wrap = true,
			text_size = "$font.size.sm",
			color = "$text.tertiary",
		},
	}
end

function M.Dialog(): Node
	return ds.Dialog {
		open = open,
		title = function(): string
			return locale.s(if editing:get() then "settings.automations.form.edit_title" else "settings.automations.form.new_title")
		end,
		confirm = {
			label = ui.t("settings.automations.form.send") :: any,
			disabled = function(): boolean
				return request() == nil
			end,
			on_click = function()
				local params, chat = request(), target:peek()
				if params and chat then
					data.ask(chat, params)
				end
			end,
		},
		build = body,
	}
end

return M
