import type { ClientMessage }       from '../shared/protocol.js'
import { compareTransactions }     from '../shared/protocol.js'
import type { Transaction }         from '../shared/protocol.js'
import type { User }                from '../shared/protocol.js'
import type { AcceptedTransaction } from './acknowledgments.js'
import { acknowledge }             from './acknowledgments.js'
import { broadcast }               from './broadcast.js'
import type { Connection }          from './connection.js'
import type { Receipts }            from './receipts.js'
import type { JournalObserver }     from './server.js'
import type { Session }             from './sessions.js'

type Push = Extract<ClientMessage, { type: 'push' }>

export class Transactions
{

	constructor(private readonly receipts: Receipts, private readonly onJournal?: JournalObserver) {}

	push(session: Session, connection: Connection, user: User, { detached, transactions }: Push)
	{
		const accepted = new Map<string, AcceptedTransaction>()

		const live:      Transaction[] = []
		const recovered: Transaction[] = []

		for (const transaction of transactions) {
			if (accepted.has(transaction.id)) continue

			const known = session.journal.get(transaction.id)

			if (known) {
				accepted.set(known.id, { sent: transaction, stored: known })
				continue
			}

			const receipt = this.receipts.accept(session.id, transaction, user)
			const current = receipt.transaction
			const batch   = receipt.recovered ? recovered : live

			accepted.set(current.id, { sent: transaction, stored: current })
			batch.push(current)
		}

		for (const transaction of recovered.concat(live)) {
			session.journal.add(transaction)
		}
		if (live.length || recovered.length) {
			this.onJournal?.(session.id, session.journal.size)
		}
		if (accepted.size) {
			if (detached) {
				session.deferEviction = true
			}
			connection.send(acknowledge(session.id, accepted.values(), user))
		}

		const retained = (transaction: Transaction) => session.journal.get(transaction.id) === transaction

		this.broadcastBatch(session, connection, recovered.filter(retained), true)
		this.broadcastBatch(session, connection, live.filter(retained))
	}

	private broadcastBatch(session: Session, connection: Connection, transactions: Transaction[], recovered?: true)
	{
		if (!transactions.length) return

		broadcast(session.participants, {
			type: 'transactions',
			session: session.id,
			transactions: transactions.sort(compareTransactions),
			recovered
		}, connection.client)
	}

}
