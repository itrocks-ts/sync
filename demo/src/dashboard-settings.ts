
export type Layout = 'grid' | 'plain' | 'stack' | 'trio'

export function readDashboard(query: URLSearchParams, maxClients: number)
{
	const mode = query.get('layout')
	const count = Math.min(positiveNumber(query.get('clients')) ?? 0, maxClients)
	const positions = new Map<string, number | null>()
	const used = new Set<number>()
	const windows = new Set<string>()
	const clients: number[] = []

	for (let index = 1; index <= maxClients; index ++) {
		const slot = query.get('c' + index)
		const window = query.has('w' + index)
		if ((index > count) && (slot === null) && !window) continue
		clients.push(index)
		readPosition('client-' + index, slot, window || ((positiveNumber(slot) ?? 0) > 4))
	}
	readPosition('server', query.get('s'), query.has('ws'))
	if (!clients.length && !query.has('s') && !query.has('ws')) {
		for (let index = 1; index <= Math.min(2, maxClients); index ++) clients.push(index)
	}
	const layout: Layout =
		((mode === 'grid') || (mode === 'plain') || (mode === 'stack') || (mode === 'trio')) ? mode   :
		used.has(4)                                                                      ? 'grid' :
		'trio'
	return { clients, layout, positions, windows }

	function readPosition(id: string, value: string | null, window: boolean)
	{
		if (window) {
			windows.add(id)
			positions.set(id, null)
			return
		}
		if (value === null) return
		const slot = positiveNumber(value)
		if (!slot || (slot > 4) || used.has(slot)) {
			positions.set(id, null)
			return
		}
		positions.set(id, slot)
		used.add(slot)
	}
}

function positiveNumber(value: string | null): number | undefined
{
	if (!value || !/^[1-9]\d*$/.test(value)) return
	const number = Number(value)
	if (Number.isSafeInteger(number)) return number
}
