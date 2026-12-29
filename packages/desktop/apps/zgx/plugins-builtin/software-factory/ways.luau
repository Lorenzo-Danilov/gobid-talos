--!strict

local Button = require("@ds/button")

return function(zeron: any, Runner: any): any
	local function choice(label: string, tone: string, on_click: () -> ()): Node
		return Button { label, tone = tone :: any, size = "xs", grow = 1, min_w = 64, on_click = on_click }
	end

	return function(props: { id: string, step: (task: any, id: string) -> any, on_open: (id: string) -> (), short: boolean? }): Node
		local id = props.id
		local function look(tone: string, label: string?): Node
			return choice(label or zeron.s("way.look"), tone, function()
				props.on_open(id)
			end)
		end

		local function to(task: any, following: any, tone: string): Node
			local target = following.to
			local step = if target.kind == "step" then props.step(task, target.step) else nil
			local name = if step then step.title else target.step
			return choice(if target.kind == "end" then zeron.s("task.finish") else zeron.s("way.to", { step = name or "" }), tone, function()
				Runner.decide(id, target, "")
			end)
		end

		local function pair(task: any): (Node?, Node)
			local why = task.state.wait.why
			if why == "approval" then
				return look("secondary"), choice(zeron.s("way.approve"), "primary", function()
					Runner.resume(id, "")
				end)
			elseif why == "question" then
				return nil, look("primary", zeron.s("way.answer"))
			elseif why == "in_chat" then
				return nil, choice(zeron.s("task.chat"), "primary", function()
					Runner.open_chat(id)
				end)
			elseif why == "person_step" then
				local step = props.step(task, task.step)
				local ways = if step then step.next else {}
				if #ways == 2 then
					return to(task, ways[2], "secondary"), to(task, ways[1], "primary")
				elseif #ways == 1 then
					return look("secondary"), to(task, ways[1], "primary")
				end
			end
			return nil, look("primary")
		end

		return ui.presence(function(): string
			local row = Runner.rows:get()[id]
			return if row and row.task.state.is == "needs_person" then row.saved else ""
		end, function(): Node
			local row = Runner.rows:peek()[id]
			if not row or row.task.state.is ~= "needs_person" then
				return ui.div {}
			end
			local first, second = pair(row.task)
			return if props.short then second else ui.row { w_full = true, gap = 6, flex_wrap = true, first, second }
		end, { w_full = not props.short, mode = "wait" })
	end
end
