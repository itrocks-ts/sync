import { addressKey }          from './field-update.js'
import { fieldUpdate }         from './field-update.js'
import { compareTransactions } from './protocol.js'
import type { Transaction }    from './protocol.js'

export class JournalEntries
{

	private readonly entries = new Map<string, Transaction>()
	private readonly fields  = new Map<string, Transaction>()

	get size()
	{
		return this.entries.size
	}

	add(transaction: Transaction): boolean
	{
		if (this.entries.has(transaction.id)) return false

		const update = (transaction.type === 'field') && fieldUpdate(transaction.data)
		if (update) {
			const key      = addressKey(update.address)
			const previous = this.fields.get(key)
			if (previous && (compareTransactions(transaction, previous) <= 0)) return false
			if (previous) {
				this.entries.delete(previous.id)
			}
			this.fields.set(key, transaction)
		}

		this.entries.set(transaction.id, transaction)
		return true
	}

	get(id: string): Transaction | undefined
	{
		return this.entries.get(id)
	}

	ids(): IterableIterator<string>
	{
		return this.entries.keys()
	}

	values(): IterableIterator<Transaction>
	{
		return this.entries.values()
	}

}
