import type { AckReceipt }    from '../shared/protocol.js'
import type { ServerMessage } from '../shared/protocol.js'
import type { Transaction }   from '../shared/protocol.js'
import type { User }          from '../shared/protocol.js'

export interface AcceptedTransaction
{
	sent: Transaction
	stored: Transaction
}

export function acknowledge(session: string, accepted: Iterable<AcceptedTransaction>, author: User): ServerMessage
{
	const conflicts: Transaction[] = []
	const receipts: Record<string, AckReceipt> = Object.create(null)
	for (const { sent, stored } of accepted) {
		const { id, proof, user } = stored
		if (!proof || !user || !sameContent(sent, stored)) {
			conflicts.push(stored)
		}
		else if ((sent.proof === proof) && sameAuthor(sent.user, user)) {
			receipts[id] = null
		}
		else {
			receipts[id] = sameAuthor(user, author) ? proof : [proof, user]
		}
	}
	return { type: 'ack', session, receipts, transactions: conflicts.length ? conflicts : undefined }
}

function sameAuthor(first: User | undefined, second: User): boolean
{
	return (first?.id === second.id) && (first.name === second.name)
}

function sameContent(first: Transaction, second: Transaction): boolean
{
	return (first.client === second.client) && (first.timestamp === second.timestamp) && (first.type === second.type)
		&& ((first.data === second.data) || (JSON.stringify(first.data) === JSON.stringify(second.data)))
}
