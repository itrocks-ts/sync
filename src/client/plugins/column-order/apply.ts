import { mergeOrder }       from '../../collections/order.js'
import { reorderNodes }     from '../../collections/reorder-nodes.js'
import { applyColgroups }   from './colgroups.js'
import type { TableColumns } from '../../collections/table-columns.js'

interface Move
{
	elements: Element[]
	parent:   Element
}

export function applyColumns(
	table: HTMLTableElement, model: TableColumns, requested: readonly string[]
): string[] | undefined
{
	const { ids, rows, slots } = model
	const order = mergeOrder(ids, requested)
	const rank  = new Map(order.map((id, index) => [id, index]))
	const moves: Move[] = []

	const positions = (node: Element) => (slots.get(node) ?? [])
		.map(id => rank.get(id)!)
		.sort((left, right) => left - right)

	const plan = (parent: Element, elements: readonly Element[]) => {
		const ranked = elements
			.map(element => ({ element, indexes: positions(element) }))
			.filter(entry => entry.indexes.length)
		if (ranked.some(({ indexes }) => indexes.at(-1)! - indexes[0] + 1 !== indexes.length)) return false

		ranked.sort((left, right) => left.indexes[0] - right.indexes[0])
		moves.push({ elements: ranked.map(entry => entry.element), parent })
		return true
	}

	for (const row of rows) {
		if (!plan(row.row, row.cells)) return
	}

	for (const { elements, parent } of moves) reorderNodes(parent, elements)
	applyColgroups(table, model, rank)
	return order
}
