local SIDE = "#shell-sidebar"

local function open(): any
	local app = mount("shell_fixture.luau")
	app:resize(1200, 800)
	app:frames(30)
	return app
end

local function show(app: any, title: string)
	app:click(`{SIDE} >> role:button "{title}"`)
	app:frames(30)
end

local function pair(a: string, b: string): any
	return { kind = "row", key = a, children = { { kind = "leaf", id = a }, { kind = "leaf", id = b } } }
end

local function keys_of(app: any): { string }
	local out: { string } = {}
	for _, t in app:state("inset_split_trees") :: any do
		table.insert(out, t.key or t.id)
	end
	return out
end

local function paired(): any
	local app = open()
	app:command("partner_chats")
	app:frames(10)
	show(app, "Answer the review")
	app:set_state("inset_split_trees", { pair("a1", "p1"), pair("a2", "p2"), pair("a3", "p3"), pair("b2", "p5") })
	app:frames(30)
	return app
end

local function menu(app: any, id: string, item: string)
	app:right_click(`#session-tab-{id}`)
	app:frames(20)
	app:click(`role:menuitem "{item}"`)
	app:frames(40)
end

test("a chat closed and reopened is the chat showing again", function()
	local app = open()
	show(app, "Write the docs")
	expect(app:state("shell_route_path")).to_be("/session/a2")
	app:command("shell.close")
	app:frames(30)
	expect(app:state("shell_route_path")).to_be("/")
	app:command("shell.reopen_tab")
	app:frames(30)
	expect(app:state("shell_route_path")).to_be("/session/a2")
	expect(app:has("#session-tab-a2")).to_be(true)
	expect(app:state("closed_session_tabs")).to_equal({})
	app:command("shell.reopen_tab")
	app:frames(10)
	expect(app:state("shell_route_path")).to_be("/session/a2")
	expect(app:error()).to_be_nil()
end)

test("a tab of two chats comes back whole, where it was", function()
	local app = paired()
	menu(app, "a2", "Close Tab")
	expect(keys_of(app)).to_equal({ "a1", "a3", "b2" })
	menu(app, "a1", "Reopen Closed Tab")
	expect(keys_of(app)).to_equal({ "a1", "a2", "a3", "b2" })
	expect(app:state("shell_route_path")).to_be("/session/a2")
	expect(app:has("#split-pane-p2")).to_be(true)
	expect(app:error()).to_be_nil()
end)

test("tabs closed together come back one by one in their order", function()
	local app = paired()
	menu(app, "b2", "Close Other Tabs")
	expect(keys_of(app)).to_equal({ "b2" })
	for _ = 1, 3 do
		app:command("shell.reopen_tab")
		app:frames(30)
	end
	expect(keys_of(app)).to_equal({ "a1", "a2", "a3", "b2" })
	expect(app:error()).to_be_nil()
end)

test("a chat gone since gives way to the one closed before it", function()
	local app = open()
	local function leaf(id: string): any
		return { tree = { kind = "leaf", id = id }, at = 1 }
	end
	app:set_state("closed_session_tabs", { leaf("a3"), leaf("deleted"), { tree = "nonsense" }, leaf("z1") })
	app:command("shell.reopen_tab")
	app:frames(30)
	expect(app:state("shell_route_path")).to_be("/session/a3")
	expect(app:state("closed_session_tabs")).to_equal({})
	expect(app:error()).to_be_nil()
end)

test("a pane whose chat is gone is left out of the tab reopened", function()
	local app = open()
	app:set_state("closed_session_tabs", { { tree = pair("a3", "deleted"), at = 1, focus = "deleted" } })
	app:command("shell.reopen_tab")
	app:frames(30)
	expect(app:state("shell_route_path")).to_be("/session/a3")
	expect(app:has("#session-tab-a3")).to_be(true)
	expect(app:error()).to_be_nil()
end)

test("the tabs closed are remembered by the next launch, up to a limit", function()
	local first = open()
	show(first, "Tidy the tests")
	first:command("shell.close")
	first:frames(30)
	expect(#(first:state("closed_session_tabs") :: any)).to_be(1)

	local app = open()
	app:command("shell.reopen_tab")
	app:frames(30)
	expect(app:state("shell_route_path")).to_be("/session/a3")

	local many = {}
	for i = 1, 40 do
		table.insert(many, { tree = { kind = "leaf", id = `old{i}` }, at = 1 })
	end
	app:set_state("closed_session_tabs", many)
	app:command("shell.close")
	app:frames(30)
	local kept = app:state("closed_session_tabs") :: any
	expect(#kept).to_be(25)
	expect(kept[25].tree.id).to_be("a3")
	expect(app:error()).to_be_nil()
end)
