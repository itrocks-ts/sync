import { compareTransactions } from '../../../shared/protocol.js'
import type { Transaction }    from '../../../shared/protocol.js'
import type { Plugin }         from '../../plugin.js'
import type { PluginContext }  from '../../plugin.js'
import { orderChanged }        from '../../collections/order.js'
import { applyColumns }        from './apply.js'
import { columnsOf }           from '../../collections/table-columns.js'

interface RequestedOrder
{
	collection: string
	columns:    string[]
}

interface OrderedColumns
{
	order: RequestedOrder
	transaction: Transaction
}

function orderOf(transaction: Transaction): RequestedOrder | undefined
{
	if ((transaction.type !== 'order-columns') || !transaction.data || (typeof transaction.data !== 'object')) {
		return undefined
	}

	const data = transaction.data as Partial<RequestedOrder>
	if (
		(typeof data.collection === 'string') && Array.isArray(data.columns)
		&& data.columns.every(id => typeof id === 'string')
	) {
		return data as RequestedOrder
	}
	return undefined
}

function tables(context: PluginContext): Map<HTMLTableElement, string>
{
	const tables = new Map<HTMLTableElement, string>()
	for (const collection of context.collections.states()) {
		const { element, id } = collection
		if (!element.matches('table, thead, tbody, tfoot')) continue

		const table = element.closest('table')
		if (table && !tables.has(table)) tables.set(table, id)
	}
	return tables
}

export function columnOrder(): Plugin
{
	return {
		name: 'column-order',
		init(context) {
			const { collections } = context
			const observed        = new WeakMap<HTMLTableElement, string[]>()
			const orders          = new Map<string, OrderedColumns>()
			let   dirty           = false
			let   revision        = collections.revision

			const receive = (transaction: Transaction) => {
				const order = orderOf(transaction)
				if (order) {
					const previous = orders.get(order.collection)
					if (!previous || (compareTransactions(previous.transaction, transaction) < 0)) {
						orders.set(order.collection, { order, transaction })
						dirty = true
					}
				}
				dirty ||= (transaction.type === 'add-row') || (transaction.type === 'remove-row')
			}

			for (const table of tables(context).keys()) {
				const model = columnsOf(table)
				if (model) observed.set(table, model.ids)
			}

			return {
				observe(records) {
					const affected = new Set<HTMLTableElement>()
					for (const record of records) {
						const node = record.target
						if (
							(record.type === 'childList') && (node instanceof Element)
							&& node.matches('table, thead, tbody, tfoot, tr, colgroup')
						) {
							const table = node.closest('table')
							if (table) affected.add(table)
						}
					}
					if (!affected.size) return
					dirty = true

					for (const [table, collection] of tables(context)) {
						if (!affected.has(table)) continue

						const model  = columnsOf(table)
						const before = observed.get(table)
						if (model && before && orderChanged(before, model.ids)) {
							receive(context.publish('order-columns', { collection, columns: model.ids }))
						}
					}
				},
				flush() {
					if (!dirty && (revision === collections.revision)) return

					dirty    = false
					revision = collections.revision

					context.mute(() => {
						for (const [table, id] of tables(context)) {
							const model = columnsOf(table)
							if (!model) continue

							const requested = orders.get(id)?.order.columns
							const order     = requested ? applyColumns(table, model, requested) : undefined

							observed.set(table, order ?? model.ids)
						}
					})
				},
				receive
			}
		}
	}
}
