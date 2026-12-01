import { JournalEntries }       from '../shared/journal-entries.js'
import { compareTransactions } from '../shared/protocol.js'
import type { Transaction }    from '../shared/protocol.js'

export class Journal
{

	private readonly transactions = new JournalEntries()

	get size()
	{
		return this.transactions.size
	}

	add(transaction: Transaction)
	{
		this.transactions.add(transaction)
	}

	get(id: string)
	{
		return this.transactions.get(id)
	}

	missingFrom(known: ReadonlySet<string>)
	{
		return [...this.transactions.values()]
			.filter(transaction => !known.has(transaction.id))
			.sort(compareTransactions)
	}

}
