local function schedule(extra: { [string]: any }): any
	local out: { [string]: any } = { id = "a", kind = "prompt", text = "Run the tests", status = "active", time_zone = "Europe/Rome", next_at = 4102444800000, expires_at = 4102531200000 }
	for key, value in extra do
		out[key] = value
	end
	return out
end

local function chat(app: any, reply: any)
	app:set_state("test_automations_terminals", {
		{ id = "t1", folder = "shop", state = { tabs = { { id = "main", title = "Checkout", kind = "main" }, { id = "agent-1", title = "Helper", kind = "agent" } } } },
	})
	app:set_state("test_automations_replies", { ["t1:main"] = reply })
end

local function open(reply: any?): any
	local app = mount("automations_fixture.luau")
	app:resize(1000, 900)
	if reply then
		chat(app, reply)
	end
	app:wait('"never shown, only waited past"', { timeout_ms = 2300 })
	app:frames(20)
	return app
end

local function ready(schedules: { any }, extra: { [string]: any }?): any
	local out: { [string]: any } = { tab = "main", schedules = schedules, workflows = {} }
	for key, value in extra or {} do
		out[key] = value
	end
	return out
end

test("automations with no Talos open says so, and why nothing runs", function()
	local app = open()
	expect(app:has('#automations-empty >> "No Talos chat is open"')).to_be(true)
	expect(app:has('"Requests and commands that Talos starts on its own at the time you choose. They only run while Talos is open on that chat: if you close it, they pause until you open the chat again."')).to_be(true)
end)

test("automations on an older Talos ask for an update instead of failing", function()
	local app = open({ unsupported = true })
	expect(app:has('"This Talos doesn’t support automations here"')).to_be(true)
	expect(app:has('role:button "New automation"')).to_be(false)
end)

test("automations list what starts, when, the state and the last outcome", function()
	local app = open(ready({
		schedule({ id = "a", cron = "0 9 * * 1-5" }),
		schedule({ id = "b", kind = "workflow", text = "cleanup", status = "stopped", every_seconds = 1800 }),
		schedule({ id = "c", text = "Send the report", status = "expired", every_seconds = 60 }),
		schedule({ id = "d", text = "Check deploy", every_seconds = 7200, retry = "d1", last = { id = "d1", state = "failed", due_at = 1700000000000, error = "network down" } }),
	}))
	expect(app:tree("#automation-a")).to_contain("Run the tests")
	expect(app:tree("#automation-a")).to_contain("Monday to Friday at 09:00")
	expect(app:tree("#automation-a")).to_contain("Active")
	expect(app:tree("#automation-a")).to_contain("Not run yet")
	expect(app:tree("#automation-b")).to_contain("Commands: cleanup")
	expect(app:tree("#automation-b")).to_contain("Every 30 minutes")
	expect(app:tree("#automation-b")).to_contain("Stopped")
	expect(app:has("#automation-renew-b")).to_be(true)
	expect(app:tree("#automation-c")).to_contain("Expired")
	expect(app:has("#automation-edit-c")).to_be(false)
	expect(app:has("#automation-delete-c")).to_be(true)
	expect(app:tree("#automation-d")).to_contain("network down")
	expect(app:has("#automation-retry-a")).to_be(false)
	app:click("#automation-retry-d")
	app:frames(10)
	local sent = app:state("test_automations_sent") :: string
	expect(sent).to_contain('"action":"retry"')
	expect(sent).to_contain('"id":"d1"')
	expect(app:has('"Helper · shop"')).to_be(false)
end)

test("automations deletion asks here first, then in the terminal", function()
	local app = open(ready({ schedule({ every_seconds = 60 }) }))
	app:click("#automation-delete-a")
	app:frames(30)
	expect(app:state("test_automations_sent")).to_be("")
	app:click('role:dialog "Delete this automation?" >> role:button "Delete"')
	app:frames(30)
	expect(app:state("test_automations_sent") :: string).to_contain('"action":"cancel"')
end)

test("a new automation is sent with its text and time", function()
	local app = open(ready({}))
	expect(app:has('"No automations in this chat"')).to_be(true)
	app:click('role:button "New automation"')
	app:frames(30)
	app:type('role:textbox "What should Talos do?"', "Check the build")
	app:fill('role:textbox "Time (24 hours)"', "18:30")
	app:frames(10)
	app:click('role:button "Ask Talos"')
	app:frames(30)
	local sent = app:state("test_automations_sent") :: string
	expect(sent).to_contain('"action":"create"')
	expect(sent).to_contain('"prompt":"Check the build"')
	expect(sent).to_contain('"cron":"30 18 * * *"')
end)

test("editing an automation sends only what changed", function()
	local app = open(ready({ schedule({ cron = "0 9 * * *" }) }))
	app:click("#automation-edit-a")
	app:frames(30)
	app:click('role:button "Ask Talos"')
	app:frames(10)
	expect(app:state("test_automations_sent")).to_be("")
	app:fill('role:textbox "Time (24 hours)"', "10:15")
	app:frames(10)
	app:click('role:button "Ask Talos"')
	app:frames(30)
	local sent = app:state("test_automations_sent") :: string
	expect(sent).to_contain('"cron":"15 10 * * *"')
	expect(sent).never.to_contain("prompt")
end)

test("automations show the request waiting in the terminal, and hold the rest until it's answered", function()
	local app = open(ready({ schedule({ every_seconds = 60 }) }, { request = { id = "r", action = "create", state = "asking" } }))
	expect(app:has('"Confirm in the Talos terminal"')).to_be(true)
	app:click("#automation-delete-a")
	app:frames(20)
	expect(app:has('role:dialog "Delete this automation?"')).to_be(false)
	chat(app, ready({ schedule({ every_seconds = 60 }) }, { request = { id = "r", action = "create", state = "refused" } }))
	expect(app:wait('"Not confirmed"', { timeout_ms = 5000 })).to_be(true)
end)

test("automations open from the settings list, under their own row", function()
	local app = mount("shell_fixture.luau")
	app:resize(1200, 1100)
	app:frames(30)
	app:command("shell.settings")
	app:frames(20)
	app:click('#settings-nav >> "Automations"')
	app:frames(20)
	expect(app:has('#settings-page >> role:heading "Automations"')).to_be(true)
	expect(app:has('#settings-nav >> "Workspace"')).to_be(true)
end)
