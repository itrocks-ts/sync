import type { ServerMessage } from '../shared/protocol.js'
import type { Transaction }   from '../shared/protocol.js'

export function acknowledge(session: string, transactions: Transaction[]): ServerMessage
{
	return {
		type: 'ack',
		session,
		ids: transactions.map(transaction => transaction.id),
		transactions
	}
}
