import type { Transaction }    from '../../shared/protocol.js'
import { compareTransactions } from '../../shared/protocol.js'

export interface Insertion
{
	after:       string | null
	row:         string
	transaction: Transaction
}

export function equalOrder(before: readonly string[], after: readonly string[]): boolean
{
	return (before.length === after.length) && before.every((id, index) => id === after[index])
}

export function mergeOrder(present: readonly string[], requested: readonly string[]): string[]
{
	const available = new Set(present)
	const ordered   = [...new Set(requested)].filter(id => available.has(id))
	const mentioned = new Set(ordered)
	let   index     = 0

	return present.map(id => mentioned.has(id)
		? ordered[index ++]
		: id)
}

export function orderChanged(before: readonly string[], after: readonly string[]): boolean
{
	const previous = new Set(before)
	const current  = new Set(after)

	return !equalOrder(
		before.filter(id => current.has(id)),
		after.filter(id => previous.has(id))
	)
}

export function rowSequence(
	initial: readonly string[],
	insertions: readonly Insertion[],
	removed: ReadonlySet<string>,
	requested?: readonly string[]
): string[]
{
	const baseline    = new Set(initial)
	const additions   = new Map<string, Insertion>()
	const children    = new Map<string | null, string[]>()
	const visited     = new Set<string>()
	const ordered: string[] = []

	// Keep the first placement for an identity. Newer siblings precede the existing continuation.
	const chronological = insertions.slice().sort((left, right) =>
		compareTransactions(left.transaction, right.transaction)
	)
	for (const insertion of chronological) {
		if (!additions.has(insertion.row)) {
			additions.set(insertion.row, insertion)
		}
	}
	const latestFirst = [...additions.values()].reverse()
	const roots       = [...new Set(requested ?? initial.filter(row => !additions.has(row)))]
	const explicit    = new Set(roots)

	const addChild = (parent: string | null, child: string) => {
		if (explicit.has(child)) return
		const siblings = children.get(parent)
		if (siblings) {
			siblings.push(child)
		}
		else {
			children.set(parent, [child])
		}
	}

	for (const { after, row } of latestFirst) {
		addChild(after, row)
	}
	initial.forEach((row, index) => {
		if (!additions.has(row)) addChild(initial[index - 1] ?? null, row)
	})

	const walk = (start: readonly string[]) => {
		const pending = [...start].reverse()

		while (pending.length) {
			const row = pending.pop()!
			if (visited.has(row)) continue
			visited.add(row)

			// Removed and temporarily unknown rows still anchor insertions.
			if (!removed.has(row) && (explicit.has(row) || baseline.has(row) || additions.has(row))) {
				ordered.push(row)
			}
			const descendants = children.get(row)
			for (let index = (descendants?.length ?? 0) - 1; index >= 0; index --) {
				pending.push(descendants![index])
			}
		}
	}

	walk(children.get(null) ?? [])
	walk(roots)
	// Unknown anchors or cyclic aliases can leave an entire branch outside the known roots.
	walk([...children.keys()].filter((id): id is string => !!id && !baseline.has(id) && !additions.has(id)).sort())
	walk(latestFirst.map(insertion => insertion.row))
	walk(initial)

	return ordered
}
