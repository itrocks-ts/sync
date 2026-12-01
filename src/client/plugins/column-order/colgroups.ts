import { reorderNodes }           from '../../collections/reorder-nodes.js'
import { rememberColumnSpan }     from '../../collections/table-columns.js'
import type { TableColumns }      from '../../collections/table-columns.js'

interface Group
{
	source: HTMLTableColElement
	spans:  Span[]
}

interface Span
{
	ids:    string[]
	size:   number
	source: HTMLTableColElement
}

interface Slot
{
	group:    HTMLTableColElement
	id?:      string
	position: number
	source:   HTMLTableColElement
}

export function applyColgroups(table: HTMLTableElement, model: TableColumns, order: ReadonlyMap<string, number>): void
{
	if (!model.groups.length) return

	const slots  = columnSlots(model, order)
	const groups = groupSlots(slots)
	const seen   = new Set<HTMLTableColElement>()
	const anchor = model.groups.at(-1)!.group.nextSibling

	const nodes = groups.map(({ source, spans }) => {
		const group = useNode(source, seen)
		if (group !== source) table.insertBefore(group, anchor)

		if (spans[0]?.source === source) {
			setSpan(group, spans[0])
		}
		else {
			const columns = spans.map(span => {
				const col = useNode(span.source, seen)
				setSpan(col, span)
				if (col.parentElement !== group) group.append(col)
				return col
			})
			reorderNodes(group, columns)
		}
		return group
	})

	reorderNodes(table, nodes)
}

function columnSlots(model: TableColumns, order: ReadonlyMap<string, number>): Slot[]
{
	const slots: Slot[] = []
	for (const { columns, group } of model.groups) {
		for (const source of columns.length ? columns : [group]) {
			const ids = model.slots.get(source) ?? []

			for (let index = 0; index < source.span; index ++) {
				const id       = ids[index]
				const position = (id ? order.get(id) : undefined) ?? order.size + slots.length

				slots.push({ group, id, position, source })
			}
		}
	}
	return slots.sort((left, right) => left.position - right.position)
}

function groupSlots(slots: readonly Slot[]): Group[]
{
	const groups: Group[] = []

	for (const { group, id, source } of slots) {
		let current = groups.at(-1)
		if (current?.source !== group) {
			current = { source: group, spans: [] }
			groups.push(current)
		}

		let span = current.spans.at(-1)
		if (span?.source !== source) {
			span = { ids: [], size: 0, source }
			current.spans.push(span)
		}
		span.size ++
		if (id) span.ids.push(id)
	}
	return groups
}

function setSpan(node: HTMLTableColElement, span: Span): void
{
	if (node.span !== span.size) node.span = span.size
	rememberColumnSpan(node, span.ids)
}

function useNode(node: HTMLTableColElement, seen: Set<HTMLTableColElement>): HTMLTableColElement
{
	if (!seen.has(node)) {
		seen.add(node)
		return node
	}
	// A group or span can become disjoint. Keep its styling on each resulting part.
	const copy = node.cloneNode(false) as HTMLTableColElement
	copy.removeAttribute('id')
	return copy
}
