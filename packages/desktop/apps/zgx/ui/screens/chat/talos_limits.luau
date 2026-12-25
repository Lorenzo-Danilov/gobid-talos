local ds = require("@ds")
local locale = require("@ds/locale")

local M = {}

export type Kind = "costUsd" | "tokens" | "turns"
export type Limit = { kind: Kind, used: number, limit: number?, remaining: number?, company: number? }
export type Look = {
	caption: (text: any) -> Node,
	small: (props: { [any]: any }) -> Node,
	level: (percent: number, calm: string) -> string,
}
type Change = (kind: Kind, value: number?) -> ()

local KINDS: { Kind } = { "costUsd", "tokens", "turns" }
local FIELD_W = 104

local function shown(kind: Kind, value: number): string
	return if kind == "costUsd" then string.format("$%.2f", value) else ds.context_usage.grouped(value)
end

local function typed_as(kind: Kind, value: number?): string
	if not value then
		return ""
	end
	return if kind == "costUsd" then string.format("%.2f", value) else string.format("%d", value)
end

function M.amount(kind: Kind, text: string): (boolean, number?)
	local clean = string.gsub(text, "[%s$]", "")
	if clean == "" then
		return true, nil
	end
	local value: number? = nil
	if kind == "costUsd" then
		if string.match(clean, "^%d+$") or string.match(clean, "^%d+[.,]%d%d?$") then
			value = tonumber((string.gsub(clean, ",", ".")))
		end
	elseif string.match(clean, "^%d+$") then
		value = tonumber(clean)
	elseif string.match(clean, "^%d%d?%d?[.,]%d%d%d") and string.match((string.gsub(clean, "[.,]%d%d%d", "")), "^%d+$") then
		value = tonumber((string.gsub(clean, "[.,]", "")))
	end
	if not value or value <= 0 then
		return false, nil
	end
	return true, value
end

local function row(kind: Kind, of: () -> Limit?, look: Look, on_change: Change): Node
	return ui.component(function(): Node
		local limit = ui.computed(function(): number?
			local now = of()
			return if now then now.limit else nil
		end)
		local text = ui.use_state(typed_as(kind, limit:peek()))
		local problem = ui.use_state(false)
		ui.effect(function()
			text:set(typed_as(kind, limit:get()))
		end)
		ui.effect(function()
			text:get()
			problem:set(false)
		end)
		return ui.column {
			id = `talos-side-limit-{kind}`,
			w_full = true,
			px = "$space.1",
			gap = "$space.1",
			ui.row {
				w_full = true,
				items = "center",
				gap = "$space.2",
				look.small { ui.t(`chat.talos_side.limits.{kind}`), grow = 1, min_w = 0, truncate = true, color = "$text.secondary" },
				ds.TextField {
					value = text,
					name = ui.t(`chat.talos_side.limits.{kind}`) :: any,
					placeholder = ui.t("chat.talos_side.limits.none") :: any,
					size = "sm",
					w = FIELD_W,
					inputmode = "decimal",
					select_on_focus = true,
					error = function(): string?
						return if problem:get() then locale.s(if kind == "costUsd" then "chat.talos_side.limits.wrong_cost" else "chat.talos_side.limits.wrong_whole") else nil
					end,
					on_commit = function(typed: string)
						local ok, value = M.amount(kind, typed)
						if not ok then
							problem:set(true)
						elseif value ~= limit:peek() then
							on_change(kind, value)
						end
					end,
				},
			},
			ui.show(function(): boolean
				return limit:get() ~= nil
			end, look.small {
				function(): string
					local now = of()
					if not now or not now.limit then
						return ""
					end
					local left = locale.s("chat.talos_side.limits.left", { left = shown(kind, now.remaining or 0), limit = shown(kind, now.limit) })
					return if now.company == now.limit then `{left} · {locale.s("chat.talos_side.limits.company")}` else left
				end,
				id = `talos-side-limit-left-{kind}`,
				w_full = true,
				wrap = true,
				tabular = true,
				color = function(): string
					local now = of()
					local most = if now then now.limit else nil
					return look.level(if now and most then now.used / most * 100 else 0, "$text.tertiary")
				end,
			}),
		}
	end) {}
end

function M.section(limits: () -> { Limit }, look: Look, on_change: Change): Node
	local rows: { [any]: any } = {
		id = "talos-side-limits",
		w_full = true,
		gap = "$space.2",
		ui.row { w_full = true, h = "$zeron.menu.heading", px = "$space.1", items = "center", look.caption(ui.t("chat.talos_side.limits.title")) },
	}
	for _, kind in KINDS do
		table.insert(rows, row(kind, function(): Limit?
			for _, each in limits() do
				if each.kind == kind then
					return each
				end
			end
			return nil
		end, look, on_change))
	end
	return ui.column(rows)
end

return M
