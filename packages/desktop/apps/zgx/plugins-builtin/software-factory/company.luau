--!strict

local M = {}

function M.factory(company: any, id: string): any
	for _, made in company.departments do
		if made.id == id then
			return made
		end
	end
	return company.main
end

function M.flow(made: any, id: string): any
	for _, flow in made.workflows do
		if flow.id == id then
			return flow
		end
	end
	return nil
end

function M.step(flow: any, id: string): any
	for _, step in if flow then flow.steps else {} do
		if step.id == id then
			return step
		end
	end
	return nil
end

function M.role_name(company: any, factory: string, id: string): string
	for _, owner in { M.factory(company, factory), company.main } do
		for _, role in owner.roles do
			if role.id == id then
				return role.name
			end
		end
	end
	return id
end

function M.known_as(company: any, id: string): string
	for _, owner in { company.main, table.unpack(company.departments) } do
		for _, role in owner.roles do
			if role.id == id then
				return role.name
			end
		end
	end
	return id
end

function M.in_order(made: any): { any }
	local place: { [string]: number } = {}
	local count = 0
	for _, flow in made.workflows do
		for _, step in flow.steps do
			for _, who in step.by do
				count += 1
				place[who] = place[who] or count
			end
		end
	end
	local list = table.clone(made.roles)
	table.sort(list, function(a, b)
		local first, second = place[a.id] or math.huge, place[b.id] or math.huge
		return if first == second then a.id < b.id else first < second
	end)
	return list
end

function M.factories(company: any): { any }
	local list = {}
	if #company.departments == 0 or #company.main.workflows > 0 then
		table.insert(list, company.main)
	end
	for _, made in company.departments do
		table.insert(list, made)
	end
	return list
end

return M
