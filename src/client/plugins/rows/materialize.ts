import type { Collection }  from '../../collections.js'
import type { RowCreation } from '../../collections.js'
import { bindRowColumns }  from '../../collections/table-columns.js'
import { cloneRow }        from './clone.js'
import { prepareClone }     from './clone.js'
import { cloneTemplate }    from './template.js'

export function insertionParent(collection: Collection, existing?: Element): Element
{
	if (existing?.parentElement) return existing.parentElement
	const { element } = collection
	if ((element instanceof HTMLTableElement) && element.tBodies.length) {
		return element.tBodies[0]
	}
	return element
}

export function materialize(collection: Collection, change: RowCreation, managedNaming: boolean): Element | undefined
{
	const { create, key } = collection.options
	const existing        = collection.items()

	if (typeof create === 'function') {
		const before = new Set(existing)
		const result = create(collection.element, change)

		if (result instanceof Element) {
			return before.has(result) ? undefined : result
		}
		if (typeof result === 'string' && result.trim()) {
			const range = collection.element.ownerDocument.createRange()
			range.selectNodeContents(insertionParent(collection, existing[0]))

			const element = range.createContextualFragment(result).firstElementChild
			if (element) return element
		}
		return collection.items().find(item => !before.has(item))
	}

	const model = create ? undefined : existing[0]
	const row   = create
		? cloneTemplate(collection, create)
		: model ? cloneRow(model) : cloneTemplate(collection)
	if (!row) return undefined

	const table = collection.element.closest('table')
	if (table && (row instanceof HTMLTableRowElement)) {
		bindRowColumns(table, row, (model instanceof HTMLTableRowElement) ? model : undefined)
	}
	return prepareClone(row, change.row, key, managedNaming)
}
