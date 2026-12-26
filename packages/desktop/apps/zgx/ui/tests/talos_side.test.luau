local function sample(): any
	return {
		tab = "main",
		title = "Fix the sidebar",
		location = "~/progetti/gobid-talos:develop",
		project = "gobid-talos",
		permissions = "bypassPermissions",
		model = "claude-opus-5-6",
		effort = "high",
		running = true,
		activity = "",
		waiting = false,
		panel_open = false,
		cost = 1.25,
		context = {
			tokens = 60000,
			window = 200000,
			percent = 30,
			archived = 12000,
			parts = {
				{ key = "system", tokens = 10000 },
				{ key = "tools", tokens = 20000 },
				{ key = "messages", tokens = 30000 },
			},
			compaction = { enabled = true, requested = 0, at = 160000 },
		},
		mcp = {
			{ name = "alpha", state = "connected" },
			{ name = "beta", state = "failed" },
			{ name = "gamma", state = "auth" },
			{ name = "delta", state = "pending" },
			{ name = "epsilon", state = "disabled" },
		},
		groups = {
			{
				title = "Build",
				tasks = {
					{ id = "T01", title = "Read the sidebar", status = "completed" },
					{ id = "T02", title = "Write the component", status = "running" },
					{ id = "T03", title = "Run the tests", status = "pending" },
					{ id = "T04", title = "Lint the module", status = "failed" },
					{ id = "T05", title = "Wire it in", status = "suspended" },
				},
			},
		},
	}
end

local function update(app: any, data: any)
	app:set_state("test_talos_side", data)
	app:frames(20)
	expect(app:error()).to_be_nil()
end

local function show_side(data: any): any
	local app = mount("talos_side_fixture.luau")
	app:resize(280, 1400)
	update(app, data)
	return app
end

local function press(app: any, target: string)
	app:click(target)
	app:frames(10)
end

local function node(app: any, target: string): string?
	return app:tree(target):match("@(%d+)")
end

local function top(app: any, target: string): number?
	return tonumber(app:tree(target):match(" %-?%d+,(%-?%d+) %d+x%d+"))
end

test("talos side: the sections show what the terminal's sidebar shows, in its order", function()
	local app = show_side(sample())
	local last = -math.huge
	for _, id in { "title", "context", "mcp", "todo", "footer" } do
		expect(`{id}: {app:has(`#talos-side-{id}`)}`).to_be(`{id}: true`)
		local y = top(app, `#talos-side-{id}`) or -math.huge
		expect(`{id} below: {y > last}`).to_be(`{id} below: true`)
		last = y
	end
	expect(app:has("#talos-side-empty")).to_be(false)
	expect(app:text("#talos-side-percent")).to_be("30%")
	expect(app:has('#talos-side-active >> "60,000 tokens"')).to_be(true)
	expect(app:has('#talos-side-archived >> "12,000 tokens"')).to_be(true)
	expect(app:text("#talos-side-cost")).to_be("$1.25 spent")
	expect(app:has('#talos-side-mcp-head >> "1/5"')).to_be(true)
	expect(app:has('#talos-side-todo-head >> "1/5"')).to_be(true)
	for _, state in { "Done", "In progress", "Pending", "Failed", "Suspended" } do
		expect(app:has(`role:img "{state}"`)).to_be(true)
	end
	expect(app:has('#talos-side-permissions >> "Bypass permissions"')).to_be(true)
	expect(app:has('#talos-side-folder >> "~/progetti/gobid-talos"')).to_be(true)
	expect(app:has('#talos-side-branch >> "develop"')).to_be(true)
end)

test("talos side: a section without data stays out, and with nothing at all one line says it", function()
	local app = show_side(false)
	expect(app:has("#talos-side-empty")).to_be(true)
	for _, id in { "title", "context", "mcp", "todo", "footer" } do
		expect(app:has(`#talos-side-{id}`)).to_be(false)
	end
	local bare = sample()
	bare.context = nil
	bare.cost = 0
	bare.mcp = {}
	bare.groups = {}
	bare.model = ""
	bare.permissions = nil
	bare.location = ""
	bare.project = ""
	update(app, bare)
	expect(app:has("#talos-side-title")).to_be(true)
	expect(app:has("#talos-side-empty")).to_be(false)
	for _, id in { "context", "mcp", "todo", "footer" } do
		expect(app:has(`#talos-side-{id}`)).to_be(false)
	end
	bare.cost = 0.5
	update(app, bare)
	expect(app:text("#talos-side-cost")).to_be("$0.50 spent")
	expect(app:has("#talos-side-active")).to_be(false)
end)

test("talos side: new data changes the same nodes and keeps what was opened and closed", function()
	local app = show_side(sample())
	press(app, "#talos-side-details-toggle")
	press(app, "#talos-side-mcp-toggle")
	expect(app:has("#talos-side-details")).to_be(true)
	expect(app:has("#talos-side-server-alpha")).to_be(false)
	local targets = {
		"#talos-side-scroll",
		"#talos-side-title",
		"#talos-side-context",
		"#talos-side-bar",
		"#talos-side-segment-messages",
		"#talos-side-legend-messages",
		"#talos-side-compaction",
		"#talos-side-mcp-head",
		"#talos-side-task-T02",
		"#talos-side-model",
	}
	local before: { [string]: string? } = {}
	for _, target in targets do
		before[target] = node(app, target)
		expect(before[target]).never.to_be_nil()
	end
	local later = sample()
	later.title = "Another title"
	later.cost = 2
	later.context.tokens = 90000
	later.context.percent = 45
	later.context.parts[3].tokens = 60000
	later.mcp[2].state = "connected"
	later.groups[1].tasks[2].status = "completed"
	update(app, later)
	for _, target in targets do
		expect(`{target} @{node(app, target)}`).to_be(`{target} @{before[target]}`)
	end
	expect(app:text("#talos-side-title")).to_be("Another title")
	expect(app:has('#talos-side-legend-messages >> "60k"')).to_be(true)
	expect(app:has("#talos-side-server-alpha")).to_be(false)
	expect(app:has('#talos-side-mcp-head >> "2 active"')).to_be(true)
	expect(app:has('#talos-side-todo-head >> "2/5"')).to_be(true)
end)

test("talos side: the scroll stays where it was while data arrives", function()
	local app = show_side(sample())
	app:resize(280, 300)
	app:frames(10)
	local start = top(app, "#talos-side-title")
	app:scroll("#talos-side-scroll", 80)
	app:frames(30)
	local scrolled = top(app, "#talos-side-title")
	expect(scrolled).never.to_be(start)
	local later = sample()
	later.context.tokens = 61000
	update(app, later)
	expect(top(app, "#talos-side-title")).to_be(scrolled)
end)

test("talos side: the compaction row, the MCP header and the model call back", function()
	local app = show_side(sample())
	expect(app:has("#talos-side-details")).to_be(false)
	press(app, "#talos-side-details-toggle")
	expect(app:has('#talos-side-legend-buffer >> "40k"')).to_be(true)
	expect(app:has('#talos-side-legend-free >> "50.0%"')).to_be(true)
	expect(app:has('#talos-side-compaction >> "Automatic · 160k"')).to_be(true)
	expect(app:has("#talos-side-server-epsilon")).to_be(false)
	press(app, "#talos-side-compaction")
	press(app, "#talos-side-mcp-head")
	press(app, "#talos-side-mcp-more")
	press(app, "#talos-side-model")
	expect(app:state("test_talos_side_heard")).to_be("compaction;mcp;mcp;model;")
end)

test("talos side: tasks close to what is left, and without tasks the details are open", function()
	local app = show_side(sample())
	press(app, "#talos-side-todo-head")
	expect(app:has("#talos-side-task-T02")).to_be(false)
	expect(app:has('#talos-side-todo-head >> "4 remaining"')).to_be(true)
	local idle = sample()
	idle.groups = {}
	idle.mcp = { idle.mcp[1], idle.mcp[2] }
	update(app, idle)
	expect(app:has("#talos-side-todo")).to_be(false)
	expect(app:has("#talos-side-details")).to_be(true)
	expect(app:has("#talos-side-mcp-toggle")).to_be(false)
end)

test("talos side: the context numbers are copied as JSON", function()
	local app = show_side(sample())
	press(app, "#talos-side-details-toggle")
	press(app, "#talos-side-export")
	expect(app:has('#talos-side-export >> "Copied"')).to_be(true)
	local out = app:clipboard()
	for _, piece in { '"version":1', '"tokens":60000', '"window":200000', '"key":"messages"', '"archived":12000' } do
		expect(out).to_contain(piece)
	end
end)

local function limited(over: any?): any
	local data = sample()
	data.limits = over or {
		{ kind = "costUsd", used = 1.8, limit = 5, remaining = 3.2 },
		{ kind = "tokens", used = 480000, limit = 500000, remaining = 20000, company = 500000 },
		{ kind = "turns", used = 4 },
	}
	return data
end

local function type_limit(app: any, name: string, text: string)
	app:fill(`role:textbox "{name}"`, text)
	app:key("Enter")
	app:frames(10)
end

test("talos side: each limit says what is left, and an older terminal without limits shows none", function()
	local app = show_side(limited())
	expect(app:text("#talos-side-limit-left-costUsd")).to_be("$3.20 left of $5.00")
	expect(app:text("#talos-side-limit-left-tokens")).to_be("20,000 left of 500,000 · company maximum")
	expect(app:has("#talos-side-limit-turns")).to_be(true)
	expect(app:has("#talos-side-limit-left-turns")).to_be(false)
	update(app, limited({ { kind = "costUsd", used = 2, limit = 5, remaining = 3 } }))
	expect(app:text("#talos-side-limit-left-costUsd")).to_be("$3.00 left of $5.00")
	update(app, sample())
	expect(app:has("#talos-side-limits")).to_be(false)
end)

test("talos side: a limit is typed, changed and taken away; a wrong amount is said and not sent", function()
	local app = show_side(limited())
	type_limit(app, "Turns", "20")
	type_limit(app, "Spending ($)", "2,50")
	type_limit(app, "Tokens", "250,000")
	expect(app:state("test_talos_side_heard")).to_be("turns=20;costUsd=2.5;tokens=250000;")
	type_limit(app, "Spending ($)", "")
	expect(app:state("test_talos_side_heard")).to_be("turns=20;costUsd=2.5;tokens=250000;costUsd=none;")
	type_limit(app, "Turns", "1.5")
	expect(app:has('"Enter a whole number"')).to_be(true)
	type_limit(app, "Spending ($)", "1,000")
	expect(app:has('"Enter an amount, such as 2.50"')).to_be(true)
	expect(app:state("test_talos_side_heard")).to_be("turns=20;costUsd=2.5;tokens=250000;costUsd=none;")
end)
