local function boxes(app: any, id: string): { { y: number, h: number } }
	local out = {}
	for y, h in app:tree(id):gmatch(" [%-%d.]+,([%-%d.]+) [%d.]+x([%d.]+)") do
		table.insert(out, { y = tonumber(y) :: number, h = tonumber(h) :: number })
	end
	return out
end

local GAP = 16
local ESTIMATED_PARAGRAPH = 4 * 22 + GAP
local ESTIMATED_RUN = 4 * ESTIMATED_PARAGRAPH

local function two_paragraphs(app: any, id: string): number
	local all = boxes(app, id)
	local before, last = all[#all - 1], all[#all]
	return last.y + last.h - before.y
end

test("a run judged away before it hears its own size keeps the height it was laid out at, not a guess", function()
	local app = mount("markdown_window_fixture.luau")
	app:frames(30)
	expect(app:error()).to_be_nil()
	local last_two = two_paragraphs(app, "#whole")
	expect(last_two > 2 * ESTIMATED_PARAGRAPH).to_be(true)
	expect(boxes(app, "#row")[1].h).to_be(2 * (ESTIMATED_RUN + GAP) + last_two)
end)
