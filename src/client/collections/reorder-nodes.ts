
export function reorderByParent(rows: readonly (Element | undefined)[]): void
{
	const parents = new Map<Element, Element[]>()

	for (const row of rows) {
		const parent = row?.parentElement
		if (!row || !parent) continue

		const siblings = parents.get(parent)
		if (siblings) {
			siblings.push(row)
		}
		else {
			parents.set(parent, [row])
		}
	}
	for (const [parent, children] of parents) reorderNodes(parent, children)
}

export function reorderNodes(parent: Element, target: readonly Element[]): void
{
	const nodes   = new Set(target)
	const current = [...parent.children].filter(node => nodes.has(node))
	if ((current.length === target.length) && current.every((node, index) => node === target[index])) return

	const stationary = stationaryNodes(current, target)
	const movable    = parent as Element & { moveBefore?(node: Node, reference: Node | null): void }
	let   reference  = current.at(-1)?.nextSibling ?? null

	for (let index = target.length - 1; index >= 0; index --) {
		const node = target[index]
		if (!stationary.has(node)) {
			if (movable.moveBefore) {
				movable.moveBefore(node, reference)
			}
			else {
				parent.insertBefore(node, reference)
			}
		}
		reference = node
	}
}

function stationaryNodes(current: readonly Element[], target: readonly Element[]): ReadonlySet<Element>
{
	const indices  = new Map(current.map((node, index) => [node, index]))
	const ends: number[] = []
	const previous: number[] = []

	// The longest increasing subsequence is the largest set of elements already in order.
	target.forEach((node, index) => {
		const position = indices.get(node)!
		let   left     = 0
		let   right    = ends.length

		while (left < right) {
			const middle = Math.floor((left + right) / 2)
			if (indices.get(target[ends[middle]])! < position) {
				left = middle + 1
			}
			else {
				right = middle
			}
		}

		previous[index] = ends[left - 1] ?? -1
		ends[left]      = index
	})

	const stationary = new Set<Element>()
	let   index      = ends.at(-1) ?? -1

	while (index >= 0) {
		stationary.add(target[index])
		index = previous[index]
	}
	return stationary
}
