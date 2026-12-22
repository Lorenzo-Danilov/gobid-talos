local DiveChat = require("../screens/chat/dive_chat")

local MODELS = {
	{ value = "claude-code/claude-haiku-5-5", harness = "claude-code" },
	{ value = "talos/claude-code/claude-opus-5-5", harness = "talos", default = true },
	{ value = "talos/claude-code/claude-haiku-4-5-20251001", harness = "talos" },
	{ value = "talos/claude-code/claude-haiku-5-5", harness = "talos" },
}

test("Gobid Dive chat: Talos's Haiku 5.5, not Claude Code's nor Haiku 4.5", function()
	local m = DiveChat.model_in(MODELS)
	expect(m).never.to_be_nil()
	expect((m :: any).value).to_be("talos/claude-code/claude-haiku-5-5")
	expect(DiveChat.EFFORT).to_be("low")
	expect(DiveChat.OPTIONS.profile).to_be("dive")
end)

test("Gobid Dive chat: without Haiku 5.5 it falls back on Talos's default to change", function()
	local without = { MODELS[1], MODELS[2], MODELS[3] }
	expect(DiveChat.model_in(without)).to_be_nil()
	expect((DiveChat.talos_model(without) :: any).value).to_be("talos/claude-code/claude-opus-5-5")
	expect(DiveChat.listed({ { id = "claude-code" }, { id = "talos" } })).to_be(true)
	expect(DiveChat.listed({ { id = "claude-code" } })).to_be(false)
end)

test("Gobid Dive chat: only the Dive profile's options count as a Dive chat", function()
	expect(DiveChat.is_dive({ profile = "dive" })).to_be(true)
	expect(DiveChat.is_dive({ profile = "talos" })).to_be(false)
	expect(DiveChat.is_dive({})).to_be(false)
	expect(DiveChat.is_dive(nil)).to_be(false)
end)
