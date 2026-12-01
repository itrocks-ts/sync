import { compareTransactions } from '../../../shared/protocol.js'
import type { Transaction }    from '../../../shared/protocol.js'
import type { RowAssociation } from './matching.js'

export interface Projection
{
	aliases: ReadonlyMap<string, string>
	paired: ReadonlySet<string>
}

export interface Proposal extends RowAssociation
{
	transaction: Transaction
}

export function identityRank(id: string): number
{
	if (id.startsWith('key:')) return 0
	if (id.startsWith('initial:')) return 2
	return 1
}

export function projectAssociations(proposals: Iterable<Proposal>): Projection
{
	const aliases = new Map<string, string>()
	const groups  = new Map<string, readonly string[]>()
	const ordered = [...proposals].sort((first, second) => compareTransactions(first.transaction, second.transaction))

	for (const proposal of ordered) {
		const first  = aliases.get(proposal.first) ?? proposal.first
		const second = aliases.get(proposal.second) ?? proposal.second
		if (first === second) continue

		const members = [...(groups.get(first) ?? [first]), ...(groups.get(second) ?? [second])]
		if (new Set(members.map(identityRank)).size !== members.length) continue

		const canonical = (identityRank(first) < identityRank(second)) ? first : second
		for (const id of members) {
			if (id !== canonical) {
				aliases.set(id, canonical)
			}
		}
		groups.delete(first)
		groups.delete(second)
		groups.set(canonical, members)
	}

	return { aliases, paired: new Set([...groups.values()].flat()) }
}
