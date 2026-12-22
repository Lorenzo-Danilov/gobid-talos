-- Remote access for OpenCode's apps: the engine's OpenCode-compatible server (crates/mcp/src/opencode/remote.rs),
-- with the settings OpenCode's own service has. Settings → Devices shows `M.Section`; `/remote` opens `M.Dialog`,
-- which asks for the app, turns the server on and shows the pairing link with its QR code.

local ds = require("@ds")
local locale = require("@ds/locale")
local toast = require("@ds/toast")
local PrivateText = require("@ds/private_text")
local CardSeed = require("@ds/card_seed")

local M = {}

M.status = ui.state("remote_status", nil :: any)
M.pairing = ui.state("remote_pairing", nil :: any)
M.busy = ui.state("remote_busy", false)
M.open = ui.state("remote_dialog_open", false)
M.step = ui.state("remote_dialog_step", "provider")

local function message(err: any): string
	if type(err) == "string" then
		return err
	elseif type(err) == "table" or type(err) == "userdata" then
		return tostring(err.message or "")
	end
	return ""
end

local function settings(): any
	local s = M.status:get()
	return if s then s.settings else nil
end

function M.refresh()
	ui.call("remote.status", {}):after(function(s: any)
		M.status:set(s)
	end, function() end)
end

function M.pair()
	ui.call("remote.pair", {}):after(function(p: any)
		M.pairing:set(p)
	end, function(err: any)
		toast.show { title = locale.s("settings.devices.remote.couldnt_pair"), body = message(err), tone = "danger" }
	end)
end

-- Applies a change and restarts the server with it; a new pairing link follows when it's on.
function M.set(patch: { [string]: any }, after: (() -> ())?)
	M.busy:set(true)
	ui.call("remote.set", patch):after(function(s: any)
		ui.batch(function()
			M.busy:set(false)
			M.status:set(s)
			M.pairing:set(nil)
		end)
		if s and s.running then
			M.pair()
		end
		if after then
			after()
		end
	end, function(err: any)
		M.busy:set(false)
		M.refresh()
		toast.show { title = locale.s("settings.devices.remote.couldnt"), body = message(err), tone = "danger" }
	end)
end

-- A tunnel or Tailscale comes up after the server: once the best address changes, the link follows it.
local function follow()
	local s = M.status:peek()
	local p = M.pairing:peek()
	if s and s.running and s.link and p and p.link and string.find(p.link, s.link, 1, true) ~= 1 then
		M.pair()
	end
end

-- Polls while `keep` says so: tunnels and Tailscale report their state as they come up.
local function watch(keep: () -> boolean)
	M.refresh()
	ui.every(2000, function(): boolean
		if not keep() then
			return false
		end
		ui.call("remote.status", {}):after(function(s: any)
			M.status:set(s)
			follow()
		end, function() end)
		return true
	end)
end

-- A QR-looking grid of the same size that carries nothing: what privacy mode blurs instead of the real code,
-- so a screen share can't be sharpened back into a working link.
local function decoy(rows: { string }, code: string): { string }
	local seed = CardSeed.hash(code)
	local out = {}
	for r, row in rows do
		local cells = table.create(#row)
		for c = 1, #row do
			local h = CardSeed.mix((seed + (r * #row + c) * 0x9e3779b9) % 0x100000000)
			table.insert(cells, if h % 2 == 0 then "1" else "0")
		end
		out[r] = table.concat(cells)
	end
	return out
end

-- The QR code, drawn as runs of modules with the 4-module white border scanners expect. With privacy mode on
-- (the one that hides emails) it shows a blurred stand-in until clicked; a new code hides again.
function M.Qr(props: { size: number }): Node
	return ui.presence(function(): string
		local p = M.pairing:get()
		local code = if p and p.code then p.code else ""
		return if PrivateText.hidden:get() then `hidden:{code}` else code
	end, function(key: string): Node
		local p = M.pairing:peek()
		local code = if p and p.code then p.code else ""
		if code == "" or not p or not p.qr then
			return ui.div { w = props.size, h = props.size, rounded = 8, bg = "$zeron.settings.rule" }
		end
		if string.sub(key, 1, 7) == "hidden:" then
			return M.HiddenQr { size = props.size, rows = p.qr, code = code }
		end
		return M.grid(p.qr, props.size)
	end, { enter = { opacity = { 0, 1 }, duration = 120 }, exit = { opacity = 0, duration = 60 }, mode = "wait" })
end

M.HiddenQr = ui.component(function(p: { size: number, rows: { string }, code: string }): Node
	local shown = ui.use_state(false)
	return ui.presence(function(): boolean
		return shown:get()
	end, function(is_shown: boolean): Node
		if is_shown then
			return ui.div {
				role = "button",
				label = ui.t("settings.devices.remote.link.hide"),
				cursor = "pointer",
				focusable = true,
				on_click = function()
					shown:set(false)
				end,
				M.grid(p.rows, p.size),
			}
		end
		return ui.div {
			role = "button",
			label = ui.t("settings.devices.remote.link.show"),
			cursor = "pointer",
			focusable = true,
			on_click = function()
				shown:set(true)
			end,
			on_key = function(e: any): boolean
				if e.key == "Enter" or e.key == " " then
					shown:set(true)
					return true
				end
				return false
			end,
			focus = { outline = "$zeron.focus.width", outline_color = "$zeron.focus.ring", outline_offset = 2 },
			rounded = 8,
			overflow = "hidden",
			ui.div { blur = 10, aria_hidden = true, M.grid(decoy(p.rows, p.code), p.size) },
			ui.column {
				absolute = true,
				left = 0,
				right = 0,
				top = 0,
				bottom = 0,
				items = "center",
				justify = "center",
				ds.Badge { ui.t("settings.devices.remote.link.show"), size = "sm" },
			},
		}
	end, { enter = { opacity = { 0, 1 }, duration = 120 }, mode = "wait" })
end)

function M.grid(rows: { string }, size: number): Node
	do
		local props = { size = size }
		local n = #rows
		local m = math.max(1, math.floor(props.size / (n + 8)))
		local lines = {}
		for _, row in rows do
			local runs = {}
			local i = 1
			while i <= #row do
				local c = string.sub(row, i, i)
				local j = i
				while j < #row and string.sub(row, j + 1, j + 1) == c do
					j += 1
				end
				table.insert(runs, ui.div { w = (j - i + 1) * m, h = m, shrink = 0, bg = if c == "1" then "#000000" else "#ffffff" })
				i = j + 1
			end
			table.insert(lines, ui.row(runs))
		end
		return ui.column {
			label = ui.t("settings.devices.remote.link.qr"),
			bg = "#ffffff",
			p = 4 * m,
			rounded = 8,
			shrink = 0,
			ui.column(lines),
		}
	end
end

local function copy_link()
	local p = M.pairing:peek()
	if p and p.link then
		ui.clipboard.write(p.link)
		toast.show { title = locale.s("settings.devices.remote.link.copied") }
	end
end

-- Link, QR code and the warnings that go with them: shared by the settings and `/remote`.
local function pairing_view(): Node
	return ui.column {
		w_full = true,
		gap = 12,
		items = "center",
		M.Qr { size = 232 },
		-- The link carries the pairing code: privacy mode blurs it like an email.
		PrivateText.Text {
			function(): string
				local p = M.pairing:get()
				return if p and p.link then p.link else locale.s("settings.devices.remote.dialog.waiting")
			end,
			name = ui.t("settings.devices.remote.link.reveal"),
			truncate = true,
			text_size = "$font.size.sm",
			line_height = "$font.line.sm",
			color = "$text.secondary",
			max_w = 420,
		},
		ui.row {
			gap = 8,
			ds.Button {
				ui.t("settings.devices.remote.link.copy"),
				tone = "secondary",
				size = "sm",
				on_click = copy_link,
			},
			ds.Button {
				ui.t("settings.devices.remote.link.new"),
				tone = "secondary",
				size = "sm",
				on_click = M.pair,
			},
		},
		ui.show(function(): boolean
			local p = M.pairing:get()
			return p ~= nil and p["local"] == true
		end, ds.Callout {
			tone = "warning",
			title = ui.t("settings.devices.remote.local_only") :: any,
		}),
		ui.show(function(): boolean
			local s = M.status:get()
			return s ~= nil and s.running and s.web == false
		end, ds.Callout {
			tone = "warning",
			title = ui.t("settings.devices.remote.web_missing") :: any,
		}),
	}
end

local function reach_text(kind: string): string
	local s = M.status:get()
	local r = if s then s[kind] else nil
	if not r or r.state == "off" then
		return locale.s(`settings.devices.remote.{kind}.description`)
	elseif r.state == "failed" then
		return locale.s("settings.devices.remote.state.failed", { error = r.error or "" })
	elseif r.state == "connected" and r.url then
		-- The address names the machine (and a tunnel's secret route): a stand-in while privacy mode is on.
		local url = if PrivateText.hidden:get() then PrivateText.stand_in(r.url) else r.url
		return locale.s("settings.devices.remote.state.connected", { url = url })
	elseif r.state == "reconnecting" then
		return locale.s("settings.devices.remote.state.reconnecting")
	end
	return locale.s("settings.devices.remote.state.starting")
end

-- A switch mirroring one boolean setting; flipping it saves.
local function toggle(key: string, label: any): Node
	return ui.component(function(): Node
		local on = ui.use_state(false)
		ui.effect(function()
			local s = settings()
			if s then
				on:set(s[key] == true)
			end
		end)
		return ds.Switch {
			value = on,
			label = label,
			on_change = function(v: boolean)
				M.set({ [key] = v })
			end,
		}
	end)({})
end

-- A text field mirroring one setting; Enter saves it through `parse`.
local function field(key: string, label: any, placeholder: any?, w: number, shown: (any) -> string, parse: (string) -> any): Node
	return ui.component(function(): Node
		local draft = ui.use_state("")
		ui.effect(function()
			local s = settings()
			if s then
				draft:set(shown(s[key]))
			end
		end)
		return ds.TextField {
			value = draft,
			name = label,
			placeholder = placeholder,
			size = "sm",
			w = w,
			on_commit = function(text: string)
				local s = settings()
				local value = parse(text)
				if s and shown(value) ~= shown(s[key]) then
					M.set({ [key] = value })
				end
			end,
		}
	end)({})
end

local function as_text(v: any): string
	return if v == nil then "" else tostring(v)
end

local function as_port(text: string): any
	local n = tonumber(string.match(text, "^%s*(%d+)%s*$") or "")
	return if n and n >= 1 and n <= 65535 then n else nil
end

local function as_list(text: string): { string }
	local out = {}
	for part in string.gmatch(text, "[^,%s]+") do
		table.insert(out, part)
	end
	return out
end

local function list_text(v: any): string
	return if type(v) == "table" then table.concat(v, ", ") else ""
end

local function select(key: string, label: any, options: () -> { any }): Node
	return ui.component(function(): Node
		local chosen = ui.use_state("")
		ui.effect(function()
			local s = settings()
			if s then
				chosen:set(s[key] or "")
			end
		end)
		return ds.Select {
			value = chosen,
			name = label,
			size = "sm",
			w = 220,
			options = options,
			on_change = function(v: any)
				local s = settings()
				if s and s[key] ~= v then
					M.set({ [key] = v })
				end
			end,
		}
	end)({})
end

local function providers(): { any }
	local out = {}
	local s = M.status:get()
	for _, p in (if s then s.providers else nil) or {} do
		table.insert(out, { value = p.id, label = p.name, icon = "smartphone" })
	end
	return out
end

local function running(): boolean
	local s = M.status:get()
	return s ~= nil and s.running == true
end

-- Settings → Devices → Remote access.
function M.Section(): Node
	return ui.component(function(): Node
		watch(function(): boolean
			return not M.open:peek()
		end)
		ui.effect(function()
			if running() and M.pairing:peek() == nil then
				M.pair()
			end
		end)
		local key = "settings.devices.remote"
		return ds.Settings.Section {
			title = ui.t(`{key}.title`),
			description = ui.t(`{key}.description`),
			ui.show(function(): boolean
				local s = M.status:get()
				return s ~= nil and s.error ~= nil
			end, ds.Callout {
				tone = "danger",
				title = ui.t(`{key}.error_title`) :: any,
				body = (function(): string
					local s = M.status:get()
					return if s and s.error then s.error else ""
				end) :: any,
			}),
			ds.Settings.Group {
				ds.Settings.Row {
					label = ui.t(`{key}.enabled.label`),
					description = ui.t(`{key}.enabled.description`),
					icon = "smartphone",
					control = toggle("enabled", ui.t(`{key}.enabled.label`)),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.provider.label`),
					description = ui.t(`{key}.provider.description`),
					control = select("provider", ui.t(`{key}.provider.label`), providers),
				},
			},
			ui.show(running, ds.Settings.Group {
				ds.Settings.Row {
					label = ui.t(`{key}.link.label`),
					description = ui.t(`{key}.link.description`),
					stacked = true,
					control = pairing_view(),
				},
			}),
			ds.Settings.Group {
				ds.Settings.Row {
					label = ui.t(`{key}.hostname.label`),
					description = ui.t(`{key}.hostname.description`),
					control = select("hostname", ui.t(`{key}.hostname.label`), function(): { any }
						return {
							{ value = "127.0.0.1", label = locale.s(`{key}.hostname.local`) },
							{ value = "0.0.0.0", label = locale.s(`{key}.hostname.network`) },
						}
					end),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.port.label`),
					description = ui.t(`{key}.port.description`),
					control = field("port", ui.t(`{key}.port.label`), nil, 96, as_text, as_port),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.tunnel.label`),
					description = function(): string
						return reach_text("tunnel")
					end,
					control = toggle("tunnel", ui.t(`{key}.tunnel.label`)),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.tailscale.label`),
					description = function(): string
						return reach_text("tailscale")
					end,
					control = toggle("tailscale", ui.t(`{key}.tailscale.label`)),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.tailscale_port.label`),
					description = ui.t(`{key}.tailscale_port.description`),
					control = field("tailscalePort", ui.t(`{key}.tailscale_port.label`), nil, 96, as_text, as_port),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.public_url.label`),
					description = ui.t(`{key}.public_url.description`),
					control = field("publicUrl", ui.t(`{key}.public_url.label`), ui.t(`{key}.public_url.placeholder`), 240, as_text, function(text: string): any
						local t = string.match(text, "^%s*(.-)%s*$") or ""
						return if t == "" then nil else t
					end),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.cors.label`),
					description = ui.t(`{key}.cors.description`),
					control = field("cors", ui.t(`{key}.cors.label`), ui.t(`{key}.cors.placeholder`), 240, list_text, as_list),
				},
				ds.Settings.Row {
					label = ui.t(`{key}.password.label`),
					description = ui.t(`{key}.password.description`),
					control = ds.Button {
						ui.t(`{key}.password.new`),
						tone = "secondary",
						size = "sm",
						busy = function(): boolean
							return M.busy:get()
						end,
						on_click = function()
							M.set({ regeneratePassword = true })
						end,
					},
				},
			},
		}
	end)({})
end

-- `/remote`: pick the app, then the server turns on and the link shows.
function M.start()
	ui.batch(function()
		M.step:set("provider")
		M.open:set(true)
	end)
	M.refresh()
end

local function choose(id: string)
	local s = settings() or {}
	local patch: { [string]: any } = { enabled = true, provider = id }
	-- Nothing else would reach this computer from a phone: listen on the network (the password still guards it).
	if (s.hostname == nil or s.hostname == "127.0.0.1" or s.hostname == "localhost") and not s.tunnel and not s.tailscale and not s.publicUrl then
		patch.hostname = "0.0.0.0"
	end
	M.step:set("link")
	M.set(patch)
end

local function provider_list(): Node
	return ui.presence(function(): string
		return tostring(#providers())
	end, function(): Node
		local rows = {}
		for _, p in providers() do
			table.insert(rows, ds.Settings.Row {
				label = p.label,
				icon = "smartphone",
				on_click = function()
					choose(p.value)
				end,
			})
		end
		if #rows == 0 then
			return ds.SkeletonRow {}
		end
		return ds.Settings.Group(rows)
	end, { w_full = true })
end

function M.Dialog(): Node
	return ui.component(function(): Node
		ui.effect(function()
			if M.open:get() then
				watch(function(): boolean
					return M.open:peek()
				end)
			end
		end)
		return ds.Dialog {
			open = M.open,
			title = ui.t("settings.devices.remote.dialog.title"),
			body = function(): string
				return if M.step:get() == "provider"
					then locale.s("settings.devices.remote.dialog.pick")
					else locale.s("settings.devices.remote.link.description")
			end,
			size = "md",
			cancel = ui.t("settings.devices.remote.dialog.done"),
			aside = {
				label = ui.t("settings.devices.remote.dialog.more"),
				on_click = function()
					M.open:set(false)
					local req: any = require
					req("@app/screens/shell/route").settings("devices")
				end,
			},
			build = function(): Node
				return ui.presence(function(): string
					return M.step:get()
				end, function(step: string): Node
					return if step == "provider" then provider_list() else pairing_view()
				end, { w_full = true, mode = "wait" })
			end,
		}
	end)({})
end

return M
