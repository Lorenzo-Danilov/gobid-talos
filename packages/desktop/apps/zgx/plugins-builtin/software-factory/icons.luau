--!strict

local DRAWN: { [string]: string } = {
	brain = '<path d="M12 5.2a2.7 2.7 0 0 0-5.2-.7 2.8 2.8 0 0 0-2.3 3.900A3.200 3.200 0 0 0 3.300 13a3.200 3.200 0 0 0 2 3.700A3 3 0 0 0 8.900 20a2.900 2.900 0 0 0 3.100-2.600z"/><path d="M12 5.200a2.700 2.700 0 0 1 5.200-.7 2.800 2.800 0 0 1 2.300 3.900 3.200 3.200 0 0 1 1.200 4.600 3.200 3.200 0 0 1-2 3.700A3 3 0 0 1 15.100 20a2.900 2.900 0 0 1-3.100-2.600z"/><path d="M8.200 9.300c.300 1.300 1.200 2 2.300 2.100M15.800 14.400c-.300-1.300-1.200-2-2.300-2.100"/>',
	shapes = '<path d="M12 3.300l4.200 7H7.800z"/><rect x="3.800" y="13.700" width="6.900" height="6.900" rx="1.300"/><circle cx="17" cy="17.200" r="3.600"/>',
	shop = '<path d="M4.300 10.500V19a1.500 1.500 0 0 0 1.500 1.500h12.400a1.500 1.500 0 0 0 1.500-1.500v-8.500"/><path d="M5.200 3.500h13.600l2 5.200a2.900 2.900 0 0 1-5.800.4 3 3 0 0 1-6 0 2.900 2.900 0 0 1-5.800-.4z"/><path d="M9.500 20.300v-4.600h5v4.600"/>',
	bug = '<rect x="7.500" y="7.800" width="9" height="12.200" rx="4.500"/><path d="M9.200 8a2.800 2.800 0 0 1 5.600 0M12 11.500V20M7.500 12.500H3.800M20.200 12.500h-3.700M8 16.800l-3 2M16 16.800l3 2M8 9.700L5.300 7.500M16 9.700l2.700-2.200M10 5.400L8.700 3.500M14 5.400l1.300-1.900"/>',
}

return function(props: { name: string, size: number? }): Node
	local size = props.size or 17
	return ui.svg {
		code = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">{DRAWN[props.name]}</svg>`,
		w = size,
		h = size,
		shrink = 0,
		aria_hidden = true,
		tint = "currentColor",
	}
end
