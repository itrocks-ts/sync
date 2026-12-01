import { compareTransactions } from '../../../shared/protocol.js'
import type { Transaction }    from '../../../shared/protocol.js'
import type { Collection }     from '../../collections.js'
import type { Plugin }         from '../../plugin.js'
import type { PluginContext }  from '../../plugin.js'
import type { FindNamingIndex } from './algorithm.js'
import { findNamingIndex }      from './algorithm.js'
import { applyNames }           from './attributes.js'
import { controlNames }         from './attributes.js'
import type { ElementNames }    from './attributes.js'
import { indexOverlaps }        from './attributes.js'
import { namesOverlap }         from './attributes.js'
import { parseNames }           from './attributes.js'
import { readNames }            from './attributes.js'
import { rememberNames }        from './attributes.js'
import { renameRow }            from './attributes.js'

export type { FindNamingIndex } from './algorithm.js'
export type { NamingIndex }      from './algorithm.js'

interface NamingTransaction
{
	attributes: ElementNames[]
	row: string
	transaction: Transaction
}

interface Row
{
	creator: string
	element: Element
	id: string
	initial: boolean
}

const transactionType = 'name-row'

export function naming(algorithm: FindNamingIndex = findNamingIndex): Plugin
{
	return {
		name: 'naming',
		init(context) {
			const state = new Naming(context, algorithm)
			context.collections.managedNaming = true
			return {
				destroy: () => state.destroy(),
				flush:   () => state.flush(),
				observe: records => state.observe(records),
				receive: transaction => state.receive(transaction)
			}
		}
	}
}

function compareRows(first: Row, second: Row): number
{
	if (first.initial !== second.initial) return first.initial ? -1 : 1
	if (first.creator !== second.creator) return (first.creator < second.creator) ? -1 : 1
	if (first.id !== second.id) return (first.id < second.id) ? -1 : 1
	return 0
}

function namesSignature(attributes: readonly ElementNames[]): string
{
	return JSON.stringify(attributes.map(({ attributes, key, occurrence }) =>
		JSON.stringify([key, occurrence, attributes])).sort())
}

function occupiedNames(rows: readonly Row[])
{
	const ids   = new Set<string>()
	const names = new Set<string>()
	for (const row of rows) {
		rememberNames(row.element, names, ids)
	}
	return { ids, names }
}

function rowKey(row: string, creator: string): string
{
	return JSON.stringify([row, creator])
}

class Naming
{

	#applied = new WeakMap<Element, Transaction>()
	#dirty   = true
	#known   = new WeakSet<Element>()
	#mounted = new WeakMap<Collection, readonly Row[]>()
	#pending = new Set<string>()
	#sent    = new WeakMap<Element, string>()
	#updates = new Map<string, Map<string, NamingTransaction>>()

	constructor(readonly context: PluginContext, readonly algorithm: FindNamingIndex) {}

	destroy(): void
	{
		this.context.collections.managedNaming = false
		this.#pending.clear()
		this.#updates.clear()
	}

	flush(): void
	{
		const { collections } = this.context
		const dirty           = this.#dirty
		const pending         = this.#pending
		this.#dirty           = false
		this.#pending         = new Set()

		for (const collection of collections.states()) {
			const elements = collection.items()
			if (!dirty && !pending.has(collection.id) && this.#sameRows(collection, elements)) continue

			const initial = new Set(collection.initial.map(id => collections.canonical(collection.id, id)))
			const rows    = elements.map(element => {
				const id = collections.identify(collection, element)
				return {
					creator: collections.creator(collection.id, id) ?? this.context.client,
					element,
					id,
					initial: initial.has(id)
				}
			})

			this.#mounted.set(collection, rows)
			const ordered = [...rows].sort(compareRows)
			const updates = this.#latest(collection)
			this.context.mute(() => this.#applyCollection(collection, ordered, updates))
		}
	}

	observe(records: MutationRecord[]): void
	{
		this.#dirty ||= records.some(record =>
			(record.type === 'attributes') || (
				(record.type === 'childList')
				&& [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === Node.ELEMENT_NODE)
			))
	}

	receive(transaction: Transaction): void
	{
		if (transaction.type !== transactionType) {
			if (transaction.type !== 'field') this.#dirty = true
			return
		}

		const data = transaction.data as { attributes?: unknown, collection?: unknown, row?: unknown } | null
		if (!data || (typeof data.collection !== 'string') || (typeof data.row !== 'string')) return
		const attributes = parseNames(data.attributes)
		if (!attributes) return

		const updates = this.#updates.get(data.collection) ?? new Map<string, NamingTransaction>()
		const key     = rowKey(data.row, transaction.client)
		const current = updates.get(key)
		if (!current || (compareTransactions(transaction, current.transaction) > 0)) {
			updates.set(key, { attributes, row: data.row, transaction })
			this.#updates.set(data.collection, updates)
			this.#pending.add(data.collection)
		}
	}

	#applyCollection(collection: Collection, rows: readonly Row[], updates: ReadonlyMap<string, NamingTransaction>): void
	{
		const ids   = new Set<string>()
		const names = new Set<string>()
		for (const row of rows) {
			if (!row.initial && (row.creator !== this.context.client)) {
				const update = updates.get(rowKey(row.id, row.creator))
				if (update) {
					if (this.#applied.get(row.element) !== update.transaction) {
						applyNames(row.element, update.attributes)
						this.#applied.set(row.element, update.transaction)
					}
				}
				else if (!this.#known.has(row.element)) {
					const siblings = rows.filter(other => other !== row)
					this.#rename(collection, row, siblings, occupiedNames(siblings), true)
				}
			}
			else if (!row.initial) {
				if (namesOverlap(row.element, names, ids)) {
					this.#rename(collection, row, rows.filter(other => other !== row), { ids, names })
				}
				const attributes = readNames(row.element)
				const signature  = namesSignature(attributes)
				if (signature !== this.#sent.get(row.element)) {
					this.#sent.set(row.element, signature)
					if (attributes.length) {
						this.context.publish(transactionType, { attributes, collection: collection.id, row: row.id })
					}
				}
			}

			rememberNames(row.element, names, ids)
			this.#known.add(row.element)
		}
	}

	#latest(collection: Collection): Map<string, NamingTransaction>
	{
		const latest = new Map<string, NamingTransaction>()
		for (const update of this.#updates.get(collection.id)?.values() ?? []) {
			const row      = this.context.collections.canonical(collection.id, update.row)
			const key      = rowKey(row, update.transaction.client)
			const previous = latest.get(key)
			if (!previous || (compareTransactions(update.transaction, previous.transaction) > 0)) {
				latest.set(key, update)
			}
		}
		return latest
	}

	#rename(
		collection: Collection,
		row: Row,
		siblings: readonly Row[],
		occupied: { ids: ReadonlySet<string>, names: ReadonlySet<string> },
		fresh = false
	): void
	{
		const callback = collection.options.naming
		if (callback) {
			callback(row.element, collection.element)
			return
		}
		const detected = this.algorithm(controlNames(row.element), siblings.map(other => controlNames(other.element)))
		const index    = (detected && ((fresh && siblings.length) || indexOverlaps(row.element, occupied.names, detected)))
			? detected
			: undefined
		renameRow(row.element, index, occupied.ids, row.id)
	}

	#sameRows(collection: Collection, elements: readonly Element[]): boolean
	{
		const previous = this.#mounted.get(collection)
		if (previous?.length !== elements.length) return false
		return previous.every(({ element, id }, index) => (element === elements[index])
			&& (this.context.collections.identify(collection, element) === id))
	}

}
