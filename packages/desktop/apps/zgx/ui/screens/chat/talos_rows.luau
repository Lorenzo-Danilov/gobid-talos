local M = {}

export type Kind = "model" | "effort" | "resume"
export type Row = { value: string, label: string, detail: string?, current: boolean }

function M.rows_of(which: Kind, reply: any, default_effort: string): { Row }
	local out: { Row } = {}
	if type(reply) ~= "table" then
		return out
	end
	if which == "model" then
		for _, name in reply.models or {} do
			local provider, model = string.match(name, "^([^/]+)/(.+)$")
			table.insert(out, { value = name, label = model or name, detail = provider, current = name == reply.model })
		end
	elseif which == "effort" then
		for _, effort in reply.efforts or {} do
			local label = if effort == "" then default_effort else effort
			table.insert(out, { value = if effort == "" then "default" else effort, label = label, current = effort == (reply.effort or "") })
		end
	else
		for _, saved in reply.sessions or {} do
			local title = if saved.title and saved.title ~= "" then saved.title else saved.id
			table.insert(out, { value = saved.id, label = title, current = false })
		end
	end
	return out
end

function M.matching(list: { Row }, typed: string): { Row }
	local out: { Row } = {}
	local words = string.split(string.lower(typed), " ")
	for _, row in list do
		local text = string.lower(`{row.detail or ""}/{row.label}`)
		local all = true
		for _, word in words do
			all = all and (word == "" or string.find(text, word, 1, true) ~= nil)
		end
		if all then
			table.insert(out, row)
		end
	end
	return out
end

return M
