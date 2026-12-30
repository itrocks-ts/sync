import type { Transaction }   from '../../../shared/protocol.js'
import type { Collection }    from '../../collections.js'
import type { Plugin }        from '../../plugin.js'
import type { PluginContext } from '../../plugin.js'
import { rowSequence }        from '../../collections/order.js'
import { reorderByParent }   from '../../collections/reorder-nodes.js'
import { rowHistory }         from '../../collections/row-history.js'
import { rowPlacements }      from '../../collections/row-history.js'
import { rowTransactions }    from '../../collections/row-history.js'
import { insertionParent }    from './materialize.js'
import { materialize }        from './materialize.js'
import { removeRows }         from './remove.js'

function capture(
	context: PluginContext, collection: Collection, identity: 'canonical' | 'raw'
): Map<string, Element>
{
	const { collections } = context
	return new Map(collection.items().map(element => [
		(identity === 'raw') ? collections.rawIdentity(collection, element) : collections.identify(collection, element),
		element
	]))
}

function replay(
	context: PluginContext,
	collection: Collection,
	history: readonly Transaction[],
	plans: WeakMap<Collection, string>,
	displaced: Map<string, Element>
): boolean
{
	const { collections } = context
	const canonical       = (row: string) => collections.canonical(collection.id, row)
	const changes         = rowHistory(history, canonical)
	const { additions, rawRemoved, removed } = changes
	if (!additions.size && !removed.size) return false

	const existing = capture(context, collection, 'canonical')
	const deleted  = removeRows(existing, removed, row => {
		const raw = collections.rawIdentity(collection, row)
		// An alias can move the tombstone later. Keep rows without their own tombstone available to restore.
		if (!rawRemoved.has(raw)) displaced.set(raw, row)
	})
	const returning = new Map<string, { raw: string; element: Element }>()
	for (const [raw, element] of displaced) {
		if (rawRemoved.has(raw)) {
			displaced.delete(raw)
			continue
		}

		const id = canonical(raw)
		if (removed.has(id) || existing.has(id)) continue

		const previous = returning.get(id)
		if (!previous || (raw === id) || ((previous.raw !== id) && (raw < previous.raw))) {
			returning.set(id, { raw, element })
		}
	}

	const initial   = collection.initial.map(canonical)
	const roots     = collections.managedRowOrder ? undefined : [...existing.keys()].filter(id => !additions.has(id))
	const sequence  = rowSequence(initial, rowPlacements(changes, initial), removed, roots)
	const next      = sequence.find(id => existing.has(id))
	const plan      = JSON.stringify(sequence)
	let   inserted  = false
	let   pending   = false
	let   previous: Element | undefined

	for (const id of sequence) {
		let row = existing.get(id)
		if (!row) {
			const insertion = additions.get(id)
			const original  = returning.get(id)
			if (!original && !insertion) continue

			row = original?.element ?? (insertion && materialize(collection, insertion.change, collections.managedNaming))
			if (!row) {
				pending = true
				continue
			}

			const attached = collection.contains(row)
			if (!attached && row.isConnected) {
				pending = true
				continue
			}

			if (!original && insertion) {
				collections.adopt(collection, row, insertion.change.row, insertion.transaction.client)
			}
			if (!attached) {
				const following = next ? existing.get(next) : undefined
				const parent    = insertionParent(collection, previous ?? following)

				parent.insertBefore(row, previous ? previous.nextSibling : following ?? null)
				if (!collection.contains(row)) {
					row.remove()
					pending = true
					continue
				}
			}
			else if (previous && (row.parentElement === previous.parentElement) && (row !== previous.nextElementSibling)) {
				previous.after(row)
			}
			else if (!previous && next) {
				existing.get(next)?.before(row)
			}
			if (original) displaced.delete(original.raw)
			existing.set(id, row)
			inserted = true
		}
		previous = row
	}

	if (!collections.managedRowOrder && (inserted || (plans.get(collection) !== plan))) {
		reorderByParent(sequence.map(id => existing.get(id)))
		plans.set(collection, plan)
	}
	if (inserted || deleted) collections.structureChanged()
	return pending
}

export function rows(): Plugin
{
	return {
		name: 'rows',
		init(context) {
			const { collections } = context
			const observed        = new Map<Collection, string[]>()
			const plans           = new WeakMap<Collection, string>()
			const displaced       = new Map<Collection, Map<string, Element>>()
			let   dirty           = false
			let   pending         = false
			let   revision        = collections.revision
			let   shared          = false

			const remember = () => {
				const mounted = collections.states()
				for (const collection of displaced.keys()) {
					if (!mounted.includes(collection)) displaced.delete(collection)
				}
				observed.clear()
				for (const collection of mounted) {
					observed.set(collection, [...capture(context, collection, 'raw').keys()])
				}
			}
			remember()

			return {
				destroy() {
					displaced.clear()
					observed.clear()
				},
				observe(records) {
					dirty ||= pending && records.length > 0

					for (const collection of collections.states()) {
						const before = observed.get(collection)
						if (before && !collection.affected(records)) continue

						const previous = before ?? collection.initial
						const current  = capture(context, collection, 'raw')
						const known     = new Set(previous)

						observed.set(collection, [...current.keys()])

						previous.forEach((row, index) => {
							if (!current.has(row)) {
								const after = previous[index - 1] ?? null
								context.publish('remove-row', { after, collection: collection.id, row })
								dirty = true
							}
						})

						let after: string | null = null
						for (const [row, element] of current) {
							if (!known.has(row)) {
								context.publish('add-row', {
									after,
									collection: collection.id,
									deferred:   shared ? undefined : true,
									row,
									values:     context.snapshot(element)
								})
								dirty = true
							}
							after = row
						}
					}
				},
				flush() {
					if (!dirty && (revision === collections.revision)) return

					dirty    = false
					pending  = false
					const history = rowTransactions(context.history())

					context.mute(() => {
						for (const collection of collections.states()) {
							const held        = displaced.get(collection) ?? new Map<string, Element>()
							const unavailable = replay(context, collection, history.get(collection.id) ?? [], plans, held)
							pending ||= unavailable
							if (held.size) {
								displaced.set(collection, held)
							}
							else {
								displaced.delete(collection)
							}
						}
					})
					revision = collections.revision
					remember()
				},
				presence(participants)
				{
					shared = participants.length > 1
				},
				receive(transaction) {
					dirty ||= (transaction.type === 'add-row') || (transaction.type === 'remove-row')
				}
			}
		}
	}
}
