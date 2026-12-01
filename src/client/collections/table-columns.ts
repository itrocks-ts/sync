
interface CellIdentity
{
	ids:   readonly string[]
	table: HTMLTableElement
}

interface GridRow
{
	cells:       HTMLTableCellElement[]
	row:         HTMLTableRowElement
}

interface Group
{
	columns: HTMLTableColElement[]
	group:   HTMLTableColElement
}

export interface TableColumns
{
	groups: Group[]
	ids:    string[]
	rows:   GridRow[]
	slots:  ReadonlyMap<Element, readonly string[]>
}

const columnCells = new WeakMap<HTMLTableCellElement, CellIdentity>()
const firstOrders = new WeakMap<HTMLTableElement, readonly string[]>()
const headerSlots = new WeakMap<HTMLTableCellElement, string[]>()
const metadata    = new WeakMap<HTMLTableColElement, readonly string[]>()

export function bindRowColumns(table: HTMLTableElement, row: HTMLTableRowElement, model?: HTMLTableRowElement): void
{
	const baseline = firstOrders.get(table) ?? columnsOf(table)?.ids
	if (!baseline) return

	let index = 0
	for (const [offset, cell] of [...row.cells].entries()) {
		const source = model?.cells[offset]
		const known  = source ? columnCells.get(source)?.ids : undefined
		const ids    = known ?? baseline.slice(index, index + cell.colSpan)

		if (ids.length) columnCells.set(cell, { ids, table })
		index += cell.colSpan
	}
}

export function columnIdentity(element: Element): string | undefined
{
	const cell  = element.closest<HTMLTableCellElement>('td, th')
	const table = cell?.closest('table')
	if (!cell || !table) return undefined

	const known = columnCells.get(cell)
	const ids   = (known?.table === table)
		? known.ids
		: columnsOf(table)?.slots.get(cell)
	if (!ids?.length) return undefined
	return (ids.length === 1)
		? ids[0]
		: JSON.stringify(['span', ...ids.slice().sort()])
}

export function columnsOf(table: HTMLTableElement): TableColumns | undefined
{
	const grids  = rowGrids(table)
	const header = headerGrid(table, grids)
	if (!header) return undefined

	const ids    = headerIdentities(header)
	const active = new Set(ids)
	const keyed  = keyedHeaders(header, ids)
	const slots  = new Map<Element, readonly string[]>()
	const groups: Group[] = []
	let   index  = 0

	if (!firstOrders.has(table)) firstOrders.set(table, ids)

	for (const [row, cells] of grids) {
		const positions = new Map<HTMLTableCellElement, string[]>()
		cells.forEach((cell, index) => {
			if (cell && (cell.parentElement === row) && ids[index]) {
				const covered = positions.get(cell)
				if (covered) {
					covered.push(ids[index])
				}
				else {
					positions.set(cell, [ids[index]])
				}
			}
		})
		for (const [cell, covered] of positions) {
			const previous = columnCells.get(cell)
			const existing = (previous?.table === table) ? previous.ids.filter(id => active.has(id)) : undefined
			const explicit = boundColumns(cell, covered.length, keyed)
			const bound    = explicit ?? ((existing?.length === covered.length) ? existing : covered)

			columnCells.set(cell, { ids: bound, table })
			slots.set(cell, bound)
		}
	}

	for (const group of table.querySelectorAll<HTMLTableColElement>(':scope > colgroup')) {
		const columns = [...group.querySelectorAll<HTMLTableColElement>(':scope > col')]
		for (const node of columns.length ? columns : [group]) {
			const covered  = ids.slice(index, index + node.span)
			const previous = metadata.get(node)
			const existing = previous?.filter(id => active.has(id))
			const explicit = boundColumns(node, covered.length, keyed)
			const bound    = (existing?.length === covered.length) ? existing : explicit ?? covered

			metadata.set(node, bound)
			slots.set(node, bound)
			index += node.span
		}
		groups.push({ columns, group })
	}

	const rows = [...grids.keys()].map(row => ({ cells: [...row.cells], row }))
	return { ids, groups, rows, slots }
}

function boundColumns(
	element: Element, width: number, headers: ReadonlyMap<string, string[]>
): readonly string[] | undefined
{
	const key = columnKey(element) ?? element.getAttribute('headers')
	const ids = key ? headers.get(key) : undefined
	return (ids?.length === width) ? ids : undefined
}

function columnKey(element: Element): string | null
{
	return element.getAttribute('data-sync-column')
		|| element.getAttribute('data-column-id')
		|| element.getAttribute('data-key')
}

function headerGrid(
	table: HTMLTableElement, grids: ReadonlyMap<HTMLTableRowElement, HTMLTableCellElement[]>
): HTMLTableCellElement[] | undefined
{
	if (table.tHead?.rows.length) {
		const rows = [...table.tHead.rows]
		const size = Math.max(...rows.map(row => grids.get(row)?.length ?? 0))
		const grid = Array.from({ length: size }, (_, index) => {
			for (let row = rows.length - 1; row >= 0; row --) {
				const cell = grids.get(rows[row])?.[index]
				if (cell) return cell
			}
			return undefined
		})
		if (grid.every(cell => !!cell)) return grid
	}
	for (const cells of grids.values()) {
		if ([...cells].every(cell => !!cell) && cells.some(cell => (cell.localName === 'th') && (cell.scope !== 'row'))) {
			return cells
		}
	}
	return undefined
}

function headerIdentities(header: readonly HTMLTableCellElement[]): string[]
{
	const used = new Set<string>()
	for (const cell of new Set(header)) {
		for (const id of headerSlots.get(cell) ?? []) used.add(id)
	}

	const offsets = new Map<HTMLTableCellElement, number>()
	return header.map(cell => {
		const offset = offsets.get(cell) ?? 0
		const known  = headerSlots.get(cell) ?? []
		offsets.set(cell, offset + 1)
		if (known[offset]) return known[offset]

		const key   = columnKey(cell) || cell.id || cell.abbr
		const label = cell.textContent?.trim().replace(/\s+/g, ' ') ?? ''
		const basis = key ? ['key', key] : ['text', label]
		let   count = 0
		let   id    = JSON.stringify([...basis, offset, count])

		while (used.has(id)) id = JSON.stringify([...basis, offset, ++ count])
		used.add(id)
		known[offset] = id
		headerSlots.set(cell, known)
		return id
	})
}

function keyedHeaders(header: readonly HTMLTableCellElement[], ids: readonly string[]): Map<string, string[]>
{
	const keyed = new Map<string, string[]>()

	header.forEach((cell, index) => {
		const key = columnKey(cell) || cell.id
		if (!key) return

		const columns = keyed.get(key)
		if (columns) {
			columns.push(ids[index])
		}
		else {
			keyed.set(key, [ids[index]])
		}
	})

	return keyed
}

export function rememberColumnSpan(node: HTMLTableColElement, ids: readonly string[]): void
{
	metadata.set(node, ids)
}

function rowGrids(table: HTMLTableElement): Map<HTMLTableRowElement, HTMLTableCellElement[]>
{
	const grids  = new Map<HTMLTableRowElement, HTMLTableCellElement[]>()
	const active = new Map<number, { cell: HTMLTableCellElement; end: number }>()
	let   group: Element | null = null
	let   index = 0

	for (const row of table.rows) {
		if (row.parentElement !== group) {
			active.clear()
			group = row.parentElement
			index = 0
		}

		const cells: HTMLTableCellElement[] = []
		for (const [slot, item] of active) {
			if (item.end <= index) {
				active.delete(slot)
			}
			else {
				cells[slot] = item.cell
			}
		}

		let start = 0
		for (const cell of row.cells) {
			while (cells.slice(start, start + cell.colSpan).some(occupied => !!occupied)) {
				start ++
			}
			const end = (cell.rowSpan === 0) ? Infinity : index + cell.rowSpan
			for (let count = 0; count < cell.colSpan; count ++) {
				cells[start] = cell
				if (end > index + 1) active.set(start, { cell, end })
				start ++
			}
		}
		grids.set(row, cells)
		index ++
	}

	return grids
}
