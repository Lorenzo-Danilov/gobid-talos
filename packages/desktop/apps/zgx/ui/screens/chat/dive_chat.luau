-- Gobid Dive chat: a new Talos chat that guides the user around their computer. It starts on Haiku 5.5 with low
-- effort, full access and the Talos session option `profile = dive` (Talos's PC-guide instructions, Computer Use
-- already allowed, the cursor/keys overlay on). The sidebar button asks for it; the new-chat composer applies it,
-- and when Haiku 5.5 is missing from Talos's catalog it opens the model picker so the user chooses another one.

local M = {}

M.HARNESS = "talos"
M.MODEL = "claude-code/claude-haiku-5-5"
M.EFFORT = "low"
M.OPTIONS = { profile = "dive" }
-- How long the new chat waits for Talos's models before telling the user Haiku 5.5 is missing.
M.WAIT_MS = 45000

-- Whether a composer's options are the Dive profile's.
function M.is_dive(options: any): boolean
	return type(options) == "table" and options.profile == M.OPTIONS.profile
end

-- `{ seq }` of the last request from the sidebar; the composer remembers the last one it applied.
M.asked = if (ui :: any) ~= nil then ui.shared("dive_chat.asked", nil :: any) else nil :: any
local seq = 0

-- The catalog entry of Haiku 5.5 for Talos, whatever prefix the catalog gives its value.
function M.model_in(models: { any }): any?
	for _, m in models do
		if m.harness == M.HARNESS then
			local v = tostring(m.value or "")
			if v == M.MODEL or string.sub(v, -#M.MODEL - 1) == "/" .. M.MODEL then
				return m
			end
		end
	end
	return nil
end

-- Whether the catalog lists Talos among its harnesses (its models may still be on their way).
function M.listed(harnesses: { any }): boolean
	for _, h in harnesses do
		if h.id == M.HARNESS then
			return true
		end
	end
	return false
end

-- A Talos model to fall back to while the user picks: the picker opens on Talos's models.
function M.talos_model(models: { any }): any?
	local first = nil
	for _, m in models do
		if m.harness == M.HARNESS then
			if m.default then
				return m
			end
			first = first or m
		end
	end
	return first
end

function M.start()
	local route = (require :: any)("@app/screens/shell/route")
	route.new_chat()
	seq += 1
	local mine = seq
	M.asked:set({ seq = mine, waited = false })
	ui.after(M.WAIT_MS, function()
		local now = M.asked:peek()
		if type(now) == "table" and now.seq == mine then
			M.asked:set({ seq = mine, waited = true })
		end
	end)
end

function M.SidebarButton(): Node
	local ds = (require :: any)("@ds")
	local locale = (require :: any)("@ds/locale")
	return ui.row {
		id = "dive-chat-button",
		role = "button",
		focusable = true,
		cursor = "pointer",
		label = locale.s("chat.dive_chat.description"),
		w_full = true,
		gap = "$space.2",
		items = "center",
		px = "$space.2",
		py = ui.raw(6, "a row of the list"),
		rounded = "$radius.lg",
		hover = { bg = "$zeron.settings.rule" },
		on_click = M.start,
		ds.Icon { name = "cursor", size = 14, color = "$zeron.tone.accent.ink" },
		ui.text { ui.t("chat.dive_chat.button"), grow = 1, min_w = 0, truncate = true, text_size = "$font.size.sm", color = "$text.primary" },
		ui.text { ui.t("chat.dive_chat.hint"), shrink = 0, truncate = true, text_size = "$font.size.xs", color = "$text.tertiary" },
	}
end

return M
