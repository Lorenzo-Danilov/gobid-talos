local locale = require("@ds/locale")

local M = {}

export type Timing = { every_seconds: number?, cron: string?, at: string? }

local function key(name: string, args: { [string]: any }?): string
	return locale.s(`settings.automations.when.{name}`, args)
end

local function clock(hour: string, minute: string): string?
	local h, m = tonumber(hour), tonumber(minute)
	if not h or not m or h > 23 or m > 59 then
		return nil
	end
	return string.format("%02d:%02d", h, m)
end

function M.every(seconds: number): string
	if seconds % 86400 == 0 then
		return key("days", { n = seconds // 86400 })
	elseif seconds % 3600 == 0 then
		return key("hours", { n = seconds // 3600 })
	elseif seconds % 60 == 0 then
		return key("minutes", { n = seconds // 60 })
	end
	return key("seconds", { n = seconds })
end

function M.daily(cron: string): (string?, string?)
	local minute, hour, days = string.match(cron, "^%s*(%d+)%s+(%d+)%s+%*%s+%*%s+(%S+)%s*$")
	if not minute or not hour then
		return nil, nil
	end
	return clock(hour, minute), days
end

function M.cron(cron: string): string
	local time, days = M.daily(cron)
	if time and days == "*" then
		return key("daily", { time = time })
	elseif time and days == "1-5" then
		return key("weekdays", { time = time })
	elseif time and days and string.match(days, "^[0-7]$") then
		return key("weekly", { day = locale.s("time.weekday_short", { d = tostring((tonumber(days) :: number) % 7 + 1) }), time = time })
	end
	local step = string.match(cron, "^%s*%*/(%d+)%s+%*%s+%*%s+%*%s+%*%s*$")
	if step and 60 % (tonumber(step) :: number) == 0 then
		return key("minutes", { n = tonumber(step) })
	end
	return key("cron", { cron = cron })
end

function M.when(s: any): string
	if type(s.cron) == "string" then
		return M.cron(s.cron)
	elseif type(s.every_seconds) == "number" then
		return M.every(s.every_seconds)
	end
	return key("once")
end

function M.time(ms: any): string
	return if type(ms) == "number" then locale.exact(ms / 1000) else ""
end

function M.next(s: any): string
	if s.status == "active" and type(s.next_at) == "number" then
		return locale.s("settings.automations.next", { time = M.time(s.next_at), ["until"] = M.time(s.expires_at) })
	elseif s.status == "stopped" then
		return locale.s("settings.automations.stopped_why")
	elseif s.status == "expired" then
		return locale.s("settings.automations.expired_on", { time = M.time(s.expires_at) })
	end
	return locale.s("settings.automations.done_why")
end

function M.last(s: any): string
	local last = s.last
	if type(last) ~= "table" then
		return locale.s("settings.automations.last.none")
	end
	local time = M.time(last.due_at)
	if last.state == "failed" and type(last.error) == "string" and last.error ~= "" then
		return locale.s("settings.automations.last.failed_why", { time = time, error = last.error })
	end
	local known = last.state == "completed" or last.state == "failed" or last.state == "running" or last.state == "queued"
	return locale.s(`settings.automations.last.{if known then last.state else "none"}`, { time = time })
end

export type Kind = "interval" | "daily" | "weekdays" | "once" | "cron"
export type Fields = { kind: Kind, amount: string, unit: number, time: string, date: string, cron: string }

function M.fields(s: any): Fields
	local out: Fields = { kind = "daily", amount = "30", unit = 60, time = "09:00", date = os.date("%Y-%m-%d", os.time() + 86400) :: string, cron = "0 9 * * *" }
	if not s then
		return out
	end
	if type(s.cron) == "string" then
		local time, days = M.daily(s.cron)
		out.cron = s.cron
		if time and (days == "*" or days == "1-5") then
			out.kind = if days == "*" then "daily" else "weekdays"
			out.time = time
		else
			out.kind = "cron"
		end
	elseif type(s.every_seconds) == "number" then
		out.kind = "interval"
		for _, unit in { 86400, 3600, 60, 1 } do
			if s.every_seconds % unit == 0 then
				out.unit = unit
				out.amount = tostring(s.every_seconds // unit)
				break
			end
		end
	else
		out.kind = "once"
		if type(s.next_at) == "number" then
			out.date = os.date("%Y-%m-%d", s.next_at // 1000) :: string
			out.time = os.date("%H:%M", s.next_at // 1000) :: string
		end
	end
	return out
end

local function time_of(text: string): string?
	local hour, minute = string.match(text, "^%s*(%d%d?):(%d%d)%s*$")
	return if hour and minute then clock(hour, minute) else nil
end

function M.timing(f: Fields, now: number): Timing?
	if f.kind == "interval" then
		local amount = tonumber(f.amount)
		local seconds = if amount then amount * f.unit else 0
		return if seconds >= 1 and seconds <= 30 * 86400 and seconds % 1 == 0 then { every_seconds = seconds } else nil
	elseif f.kind == "cron" then
		local cron = string.match(f.cron, "^%s*(.-)%s*$") or ""
		return if string.match(cron, "^%S+%s+%S+%s+%S+%s+%S+%s+%S+$") then { cron = cron } else nil
	end
	local time = time_of(f.time)
	if not time then
		return nil
	end
	local hour, minute = string.sub(time, 1, 2), string.sub(time, 4, 5)
	if f.kind == "once" then
		local y, m, d = string.match(f.date, "^%s*(%d%d%d%d)%-(%d%d)%-(%d%d)%s*$")
		if not y then
			return nil
		end
		local at = os.time({ year = tonumber(y), month = tonumber(m), day = tonumber(d), hour = tonumber(hour), min = tonumber(minute), sec = 0 } :: any)
		local date = `{y}-{m}-{d}`
		if os.date("%Y-%m-%d", at) ~= date or at <= now then
			return nil
		end
		return { at = `{date}T{time}` }
	end
	return { cron = `{tonumber(minute)} {tonumber(hour)} * * {if f.kind == "weekdays" then "1-5" else "*"}` }
end

return M
