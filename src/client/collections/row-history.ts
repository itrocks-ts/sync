import { compareTransactions } from '../../shared/protocol.js'
import type { Transaction }   from '../../shared/protocol.js'
import type { RowCreation }   from '../collections.js'
import type { Insertion }     from './order.js'
import { creationOf }         from './row-changes.js'
import { removalOf }          from './row-changes.js'

interface Creation extends Insertion
{
	change: RowCreation
}

interface RowHistory
{
	additions: Map<string, Creation>
	removed:   Set<string>
	rawRemoved: Set<string>
	retired:   Map<string, Insertion>
}

const byHistory      = new WeakMap<readonly Transaction[], ReadonlyMap<string, readonly Transaction[]>>()
const rowOperations  = new Set(['add-row', 'order-rows', 'remove-row'])

export function rowHistory(history: readonly Transaction[], canonical: (row: string) => string): RowHistory
{
	const additions = new Map<string, Creation>()
	const removed   = new Set<string>()
	const rawRemoved = new Set<string>()
	const retired   = new Map<string, Insertion>()

	for (const transaction of history) {
		const creation = creationOf(transaction)
		if (creation) {
			const row      = canonical(creation.row)
			const previous = additions.get(row)
			if (!previous || (compareTransactions(transaction, previous.transaction) < 0)) {
				const after = (creation.after === null) ? null : canonical(creation.after)
				additions.set(row, { after, change: creation, row, transaction })
			}
		}

		const removal = removalOf(transaction)
		if (removal) {
			const row = canonical(removal.row)
			removed.add(row)
			rawRemoved.add(removal.row)
			const previous = retired.get(row)
			if ((removal.after !== undefined) && (!previous || (compareTransactions(transaction, previous.transaction) < 0))) {
				const after = (removal.after === null) ? null : canonical(removal.after)
				retired.set(row, { after, row, transaction })
			}
		}
	}

	return { additions, removed, rawRemoved, retired }
}

export function rowPlacements(history: RowHistory, initial: readonly string[]): Insertion[]
{
	const baseline = new Set(initial)
	const retired  = [...history.retired.values()].filter(({ row }) => !baseline.has(row) && !history.additions.has(row))
	return [...history.additions.values(), ...retired]
}

export function rowTransactions(history: readonly Transaction[]): ReadonlyMap<string, readonly Transaction[]>
{
	const cached = byHistory.get(history)
	if (cached) return cached

	const indexed = new Map<string, Transaction[]>()
	for (const transaction of history) {
		if (!rowOperations.has(transaction.type)) continue

		const { collection } = (transaction.data ?? {}) as { collection?: unknown }
		if (typeof collection !== 'string') continue

		const operations = indexed.get(collection)
		if (operations) {
			operations.push(transaction)
		}
		else {
			indexed.set(collection, [transaction])
		}
	}
	byHistory.set(history, indexed)
	return indexed
}
