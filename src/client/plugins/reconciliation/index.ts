import { compareTransactions } from '../../../shared/protocol.js'
import type { Transaction }    from '../../../shared/protocol.js'
import type { Collection }     from '../../collections.js'
import { fieldUpdate }         from '../../field-address.js'
import type { FieldValue }     from '../../field-value.js'
import type { Plugin }         from '../../plugin.js'
import type { PluginContext }  from '../../plugin.js'
import { matchRows }           from './matching.js'
import type { MatchRows }      from './matching.js'
import type { RowSnapshot }    from './matching.js'
import { identityRank }        from './proposals.js'
import type { Projection }     from './proposals.js'
import { projectAssociations } from './proposals.js'
import type { Proposal }       from './proposals.js'

export type { MatchRows }       from './matching.js'
export type { RowAssociation }  from './matching.js'
export type { RowSnapshot }     from './matching.js'

interface Associations
{
	projection?: Projection
	proposals: Map<string, Proposal>
}

interface BindingAttempt
{
	projection: Projection
	revision: number
}

interface RemoteRow
{
	values: Map<string, Version>
}

interface Version
{
	snapshot: boolean
	transaction: Transaction
	value: FieldValue
}

const associationType = 'associate-rows'

export function reconciliation(algorithm: MatchRows = matchRows): Plugin
{
	return {
		name: 'reconciliation',
		init(context: PluginContext) {
			const state = new Reconciliation(context, algorithm)
			return {
				flush:   source => state.flush(source),
				observe: records => state.observe(records),
				receive: transaction => state.receive(transaction)
			}
		}
	}
}

function isFieldValue(value: unknown): value is FieldValue
{
	return (value === null) || (typeof value === 'string') || (typeof value === 'boolean')
		|| (Array.isArray(value) && value.every(item => typeof item === 'string'))
}

function pairKey(first: string, second: string): string
{
	return JSON.stringify([first, second].sort())
}

class Reconciliation
{

	#associations = new Map<string, Associations>()
	#attempted    = new WeakMap<Collection, BindingAttempt>()
	#excluded     = new Map<string, Set<string>>()
	#historical   = new Map<string, Set<string>>()
	#installed    = new WeakMap<Collection, Projection>()
	#remote       = new Map<string, Map<string, RemoteRow>>()
	#resolved     = new Map<string, Map<string, RemoteRow>>()
	#rescan       = false
	#structural   = false

	constructor(readonly context: PluginContext, readonly algorithm: MatchRows) {}

	flush(source: 'local' | 'remote'): void
	{
		const { collections } = this.context
		let   blocked         = false
		for (const [id, association] of this.#associations) {
			const collection = collections.get(id)
			if (collection) {
				blocked = !this.#bind(collection, association) || blocked
			}
		}

		for (const [id, pending] of this.#remote) {
			const collection = collections.get(id)
			if (collection) {
				this.#reconcile(collection, pending)
			}
		}
		if (source === 'remote') {
			if ((this.#rescan && this.#remote.size) || (blocked && this.#structural)) {
				this.context.changed()
			}
			this.#rescan = false
			this.#structural = false
		}
	}

	observe(records: MutationRecord[]): void
	{
		for (const id of this.#associations.keys()) {
			const collection = this.context.collections.get(id)
			if (collection?.affected(records)) {
				this.#attempted.delete(collection)
			}
		}
	}

	receive(transaction: Transaction): void
	{
		const type = transaction.type
		if ((type !== associationType) && (type !== 'add-row') && (type !== 'field') && (type !== 'remove-row')) return
		if (!transaction.data || (typeof transaction.data !== 'object')) return
		const data = transaction.data as Record<string, unknown>

		if (type === associationType) {
			const { collection, first, second } = data
			if ((typeof collection === 'string') && (typeof first === 'string') && (typeof second === 'string')) {
				this.#record(collection, { first, second, transaction })
			}
		}
		else if (type === 'field') {
			const update = fieldUpdate(data)
			if (update?.address.collection && update.address.row) {
				const { address, value } = update
				const remote = this.#candidate(update.address.collection, update.address.row)
				if (remote) {
					this.#updateValue(remote, address.field, { snapshot: false, transaction, value })
				}
			}
		}
		else {
			const { collection, row, values } = data
			if ((typeof collection !== 'string') || (typeof row !== 'string')) return
			this.#structural = true
			if (type === 'remove-row') {
				this.#exclude(collection, row)
				return
			}

			const historical = this.#historical.get(collection) ?? new Set<string>()
			// A row created before the peer joined may already be in its saved copy.
			if (!this.context.replaying() && (data.deferred !== true) && !historical.has(row)) {
				if (this.#isInitial(collection, row)) {
					this.#rescan = true
				}
				else {
					this.#exclude(collection, row)
				}
				return
			}
			if (!historical.has(row)) {
				historical.add(row)
				this.#historical.set(collection, historical)
				const state = this.context.collections.get(collection)
				if (state) {
					this.#attempted.delete(state)
				}
			}

			const remote = this.#candidate(collection, row)
			if (!remote || !values || (typeof values !== 'object') || Array.isArray(values)) return
			for (const [field, value] of Object.entries(values)) {
				if (isFieldValue(value)) {
					this.#updateValue(remote, field, { snapshot: true, transaction, value })
				}
			}
		}
	}

	#bind(collection: Collection, association: Associations): boolean
	{
		const { collections } = this.context
		const projection = association.projection ??= projectAssociations(association.proposals.values())
		if (this.#installed.get(collection) === projection) return true

		const attempted  = this.#attempted.get(collection)
		const revision   = collections.revision
		if ((attempted?.projection === projection) && (attempted.revision === revision)) return false

		this.#attempted.set(collection, { projection, revision })
		const historical = this.#historical.get(collection.id) ?? new Set<string>()
		let   accepted   = false
		this.context.mute(() => {
			accepted = collections.rebind(collection.id, projection.aliases, historical)
		})
		if (accepted) {
			this.#installed.set(collection, projection)
			this.#updateCandidates(collection.id, projection.paired)
		}
		return accepted
	}

	#candidate(collection: string, row: string): RemoteRow | undefined
	{
		const known = this.#remote.get(collection)?.get(row) ?? this.#resolved.get(collection)?.get(row)
		if (known) return known

		const { collections } = this.context
		const state           = collections.get(collection)
		const paired          = state && this.#installed.get(state)?.paired.has(row)
		if (this.#excluded.get(collection)?.has(row) || state?.initial.includes(row)) {
			this.#rescan ||= this.#isInitial(collection, row)
			return
		}
		if (
			row.startsWith('key:') || (state?.initial.length === 0)
			|| (!paired && collections.findRow(collection, row) && !this.#historical.get(collection)?.has(row))
		) return

		const created: RemoteRow = { values: new Map() }
		this.#store(paired ? this.#resolved : this.#remote, collection, row, created)
		return created
	}

	#exclude(collection: string, row: string): void
	{
		for (const store of [this.#remote, this.#resolved]) {
			const candidates = store.get(collection)
			if (candidates?.delete(row) && !candidates.size) {
				store.delete(collection)
			}
		}
		const excluded = this.#excluded.get(collection) ?? new Set<string>()
		excluded.add(row)
		this.#excluded.set(collection, excluded)
	}

	#isInitial(collection: string, row: string): boolean
	{
		const { collections } = this.context
		const canonical       = collections.canonical(collection, row)
		return collections.get(collection)?.initial.some(id => collections.canonical(collection, id) === canonical) ?? false
	}

	#reconcile(collection: Collection, pending: ReadonlyMap<string, RemoteRow>): void
	{
		if (!collection.initial.length) return

		const { collections } = this.context
		const historical      = this.#historical.get(collection.id)
		const initial         = new Set(collection.initial)
		const paired          = this.#installed.get(collection)?.paired
		const mounted         = new Map(collection.items().map(element => [
			collections.rawIdentity(collection, element), element
		]))
		const remote: RowSnapshot[] = []
		for (const [id, candidate] of pending) {
			if (!candidate.values.size || paired?.has(id) || initial.has(id)) continue
			if (!historical?.has(id) && mounted.has(id)) continue
			const values = Object.fromEntries([...candidate.values].map(([key, { value }]) => [key, value]))
			remote.push({ id, values })
		}
		if (!remote.length) return

		const local: RowSnapshot[] = []
		for (const id of initial) {
			const element = mounted.get(id)
			if (element && !paired?.has(id)) {
				local.push({ id, values: this.context.snapshot(element) })
			}
		}
		if (!local.length) return

		const localIds  = new Set(local.map(row => row.id))
		const remoteIds = new Set(remote.map(row => row.id))
		for (const { first, second } of this.algorithm(local, remote)) {
			if (!localIds.has(first) || !remoteIds.has(second) || (identityRank(first) === identityRank(second))) continue
			if (this.#associations.get(collection.id)?.proposals.has(pairKey(first, second))) continue

			const transaction = this.context.publish(associationType, { collection: collection.id, first, second })
			this.#record(collection.id, { first, second, transaction })
			localIds.delete(first)
			remoteIds.delete(second)
		}
		const association = this.#associations.get(collection.id)
		if (association) {
			this.#bind(collection, association)
		}
	}

	#record(collection: string, proposal: Proposal): void
	{
		const { first, second, transaction } = proposal
		if (identityRank(first) === identityRank(second)) return

		const association = this.#associations.get(collection) ?? { proposals: new Map<string, Proposal>() }
		const key         = pairKey(first, second)
		const previous    = association.proposals.get(key)
		if (!previous || (compareTransactions(transaction, previous.transaction) < 0)) {
			association.proposals.set(key, proposal)
			association.projection = undefined
			this.#associations.set(collection, association)
		}
	}

	#store(store: Map<string, Map<string, RemoteRow>>, collection: string, id: string, row: RemoteRow): void
	{
		const candidates = store.get(collection) ?? new Map<string, RemoteRow>()
		candidates.set(id, row)
		store.set(collection, candidates)
	}

	#updateCandidates(collection: string, paired: ReadonlySet<string>): void
	{
		const pending  = this.#remote.get(collection)
		const resolved = this.#resolved.get(collection)
		for (const [id, row] of resolved ?? []) {
			if (paired.has(id)) continue
			resolved?.delete(id)
			this.#store(this.#remote, collection, id, row)
		}
		for (const [id, row] of pending ?? []) {
			if (!paired.has(id)) continue
			pending?.delete(id)
			this.#store(this.#resolved, collection, id, row)
		}
		if (pending && !pending.size) this.#remote.delete(collection)
		if (resolved && !resolved.size) this.#resolved.delete(collection)
	}

	#updateValue(remote: RemoteRow, field: string, update: Version): void
	{
		const previous = remote.values.get(field)
		if (
			!previous || (previous.snapshot && !update.snapshot)
			|| (
				(previous.snapshot === update.snapshot)
				&& (compareTransactions(update.transaction, previous.transaction) > 0)
			)
		) {
			remote.values.set(field, update)
		}
	}

}
