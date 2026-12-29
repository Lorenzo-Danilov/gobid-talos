--!strict

export type From = { project: string, factory: string, role: string, chat: string, title: string }
export type File = { key: string, project: string, path: string, factory: string, role: string, chat: string, title: string, at: number }

return function(zeron: any, Runner: any): any
	local M = {}
	M.files = ui.state("factory.files", {} :: { [string]: File })

	local function put(file: File)
		M.files:set_key({ file.key }, file)
		zeron.db
			.exec("INSERT OR REPLACE INTO files (key, project, path, factory, role, chat, title, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", {
				file.key,
				file.project,
				file.path,
				file.factory,
				file.role,
				file.chat,
				file.title,
				file.at,
			})
			:after(nil, Runner.warn)
	end

	function M.note(from: From, made: { string }?)
		for _, path in made or {} do
			local key = `{from.project}|{path}`
			local was = M.files:peek()[key]
			if not was or was.role ~= from.role or was.chat ~= from.chat then
				put({ key = key, project = from.project, path = path, factory = from.factory, role = from.role, chat = from.chat, title = from.title, at = os.time() })
			end
		end
	end

	function M.of(project: string?, role: string?): { File }
		local out: { File } = {}
		for _, file in M.files:get() do
			if file.project == project and (role == nil or file.role == role) then
				table.insert(out, file)
			end
		end
		table.sort(out, function(a, b)
			return if a.at == b.at then a.key < b.key else a.at > b.at
		end)
		return out
	end

	function M.read(project: string, files: { File }): any
		local paths = {}
		for _, file in files do
			table.insert(paths, file.path)
		end
		return Runner.ask({ op = "files", path = Runner.path(project), files = paths })
	end

	function M.begin()
		table.insert(Runner.reads, function(row: any, told: any)
			M.note({ project = row.project, factory = row.task.factory, role = row.task.state.role or "", chat = row.chat or "", title = row.task.title }, told.made)
		end)
		ui.task(function()
			local ok, rows = pcall(function(): any
				zeron.db
					.exec("CREATE TABLE IF NOT EXISTS files (key TEXT PRIMARY KEY, project TEXT NOT NULL, path TEXT NOT NULL, factory TEXT NOT NULL, role TEXT NOT NULL, chat TEXT NOT NULL, title TEXT NOT NULL, at INTEGER NOT NULL)")
					:await()
				return zeron.db.query("SELECT key, project, path, factory, role, chat, title, at FROM files"):await()
			end)
			if not ok then
				Runner.warn(rows)
				return
			end
			local known = table.clone(M.files:peek())
			for _, file in rows do
				known[file.key] = known[file.key] or file
			end
			M.files:set(known)
		end)
	end

	return M
end
