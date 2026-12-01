import { compareTransactions } from '../../../shared/protocol.js'
import type { Transaction }    from '../../../shared/protocol.js'
import type { Collection }     from '../../collections.js'
import type { Plugin }         from '../../plugin.js'
import type { PluginContext }  from '../../plugin.js'
import { rowHistory }          from '../../collections/row-history.js'
import { rowPlacements }       from '../../collections/row-history.js'
import { rowTransactions }    from '../../collections/row-history.js'
import { mergeOrder }          from '../../collections/order.js'
import { orderChanged }        from '../../collections/order.js'
import { rowSequence }         from '../../collections/order.js'
import { reorderByParent }     from '../../collections/reorder-nodes.js'

interface RequestedOrder
{
	collection: string
	rows:       string[]
}

function applyOrder(context: PluginContext, collection: Collection, history: readonly Transaction[]): void
{
	const { collections } = context
	const canonical       = (id: string) => collections.canonical(collection.id, id)
	const changes         = rowHistory(history, canonical)
	const requested       = latestOrder(history)?.map(canonical)

	if (!requested && !changes.additions.size && !changes.removed.size) return

	const present  = new Map(collection.items().map(row => [collections.identify(collection, row), row]))
	const initial  = collection.initial.map(canonical)
	const sequence = rowSequence(initial, rowPlacements(changes, initial), changes.removed, requested)
	const expected = mergeOrder([...present.keys()], sequence)
	reorderByParent(expected.map(id => present.get(id)))
}

function latestOrder(history: readonly Transaction[]): string[] | undefined
{
	let latest: Transaction | undefined
	let rows: string[] | undefined
	for (const transaction of history) {
		const order = orderOf(transaction)
		if (!order) continue
		if (!latest || (compareTransactions(latest, transaction) < 0)) {
			latest = transaction
			rows   = order.rows
		}
	}
	return rows
}

function orderOf(transaction: Transaction): RequestedOrder | undefined
{
	if ((transaction.type !== 'order-rows') || !transaction.data || (typeof transaction.data !== 'object')) {
		return undefined
	}
	const data = transaction.data as Partial<RequestedOrder>
	if (
		(typeof data.collection === 'string') && Array.isArray(data.rows) && data.rows.every(id => typeof id === 'string')
	) {
		return data as RequestedOrder
	}
	return undefined
}

export function rowOrder(): Plugin
{
	return {
		name: 'row-order',
		init(context) {
			const { collections } = context
			const observed        = new Map<Collection, string[]>()
			let   dirty           = false
			let   revision        = collections.revision

			const capture = (collection: Collection) => collection.items().map(row => collections.rawIdentity(collection, row))

			const remember = () => {
				observed.clear()
				for (const collection of collections.states()) observed.set(collection, capture(collection))
			}
			remember()
			collections.managedRowOrder = true

			return {
				destroy() {
					collections.managedRowOrder = false
				},
				observe(records) {
					for (const collection of collections.states()) {
						if (!collection.affected(records)) continue

						dirty = true
						const before = observed.get(collection)
						if (!before) continue

						const rows = capture(collection)
						if (orderChanged(before, rows)) {
							context.publish('order-rows', { collection: collection.id, rows })
						}
					}
				},
				flush() {
					if (!dirty && (revision === collections.revision)) return

					dirty    = false
					revision = collections.revision
					const history = rowTransactions(context.history())
					context.mute(() => {
						for (const collection of collections.states()) {
							applyOrder(context, collection, history.get(collection.id) ?? [])
						}
					})
					remember()
				},
				receive(transaction) {
					dirty ||= ['add-row', 'order-rows', 'remove-row'].includes(transaction.type)
				}
			}
		}
	}
}
