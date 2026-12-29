--!strict

local locale = require("@ds/locale")

export type Plan = { id: string, project: string, factory: string, role: string, text: string, every: string, day: number, hour: number, minute: number, runs: number, last: number }

local DAY = 86400
local CHECK_SECONDS = 30

return function(zeron: any, Runner: any, Crew: any): any
	local M = {}
	M.all = ui.state("factory.plans", {} :: { [string]: Plan })

	local function put(plan: Plan)
		M.all:set_key({ plan.id }, plan)
		zeron.db
			.exec("INSERT OR REPLACE INTO plans (id, project, factory, role, text, every, day, hour, minute, runs, last) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", {
				plan.id,
				plan.project,
				plan.factory,
				plan.role,
				plan.text,
				plan.every,
				plan.day,
				plan.hour,
				plan.minute,
				plan.runs,
				plan.last,
			})
			:after(nil, Runner.warn)
	end

	local function moment(day: any, hour: number, minute: number): number
		local read = os.time({ year = day.year, month = day.month, day = day.day, hour = hour, min = minute, sec = 0 })
		local shift = os.time(os.date("*t", read) :: any) - read
		return read - (os.time(os.date("*t", read - shift) :: any) - (read - shift))
	end

	function M.due(plan: Plan, now: number): number
		for back = 0, 7 do
			local day = os.date("*t", now - back * DAY) :: any
			local fits = plan.every == "day" or (plan.every == "weekdays" and day.wday > 1 and day.wday < 7) or (plan.every == "week" and day.wday == plan.day)
			local at = moment(day, plan.hour, plan.minute)
			if fits and at <= now then
				return at
			end
		end
		return 0
	end

	function M.of(project: string?, factory: string, role: string): { Plan }
		local out: { Plan } = {}
		for _, plan in M.all:get() do
			if plan.project == project and plan.factory == factory and plan.role == role then
				table.insert(out, plan)
			end
		end
		table.sort(out, function(a, b)
			return a.id < b.id
		end)
		return out
	end

	function M.weekday(day: number): string
		local now = os.time()
		local today = (os.date("*t", now) :: any).wday
		return locale.weekday(now + (day - today) * DAY)
	end

	function M.clock(hour: number, minute: number): string
		return locale.clock(moment(os.date("*t"), hour, minute))
	end

	function M.when(plan: Plan): string
		return zeron.s(`plan.on_{plan.every}`, { day = M.weekday(plan.day), time = M.clock(plan.hour, plan.minute) })
	end

	function M.add(asked: any)
		local at = os.time()
		put({
			id = `{at}-{math.random(100000, 999999)}`,
			project = asked.project,
			factory = asked.factory,
			role = asked.role,
			text = asked.text,
			every = asked.every,
			day = asked.day,
			hour = asked.hour,
			minute = asked.minute,
			runs = 1,
			last = at,
		})
	end

	function M.turn(id: string, on: boolean)
		local plan = M.all:peek()[id]
		if plan then
			local now = table.clone(plan)
			now.runs = if on then 1 else 0
			now.last = os.time()
			put(now)
		end
	end

	function M.remove(id: string)
		local rest = table.clone(M.all:peek())
		rest[id] = nil
		M.all:set(rest)
		zeron.db.exec("DELETE FROM plans WHERE id = ?", { id }):after(nil, Runner.warn)
	end

	function M.check(now: number?)
		if Runner.rules.get().hold then
			return
		end
		local at = now or os.time()
		for _, plan in M.all:peek() do
			if plan.runs == 1 and M.due(plan, at) > plan.last and Runner.path(plan.project) and Crew.status(Crew.key(plan)) == "idle" then
				local done = table.clone(plan)
				done.last = at
				put(done)
				Crew.send({ project = plan.project, factory = plan.factory, role = plan.role }, plan.text)
			end
		end
	end

	function M.begin()
		ui.task(function()
			local ok, rows = pcall(function(): any
				zeron.db
					.exec("CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, project TEXT NOT NULL, factory TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, every TEXT NOT NULL, day INTEGER NOT NULL, hour INTEGER NOT NULL, minute INTEGER NOT NULL, runs INTEGER NOT NULL, last INTEGER NOT NULL)")
					:await()
				return zeron.db.query("SELECT id, project, factory, role, text, every, day, hour, minute, runs, last FROM plans"):await()
			end)
			if not ok then
				Runner.warn(rows)
				return
			end
			local known = table.clone(M.all:peek())
			for _, plan in rows do
				known[plan.id] = known[plan.id] or plan
			end
			M.all:set(known)
			M.check()
			zeron.every(CHECK_SECONDS, M.check)
		end)
	end

	return M
end
