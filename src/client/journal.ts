import { fieldUpdate }          from '../shared/field-update.js'
import { JournalEntries }       from '../shared/journal-entries.js'
import { compareTransactions } from '../shared/protocol.js'
import type { Transaction }    from '../shared/protocol.js'

export class Journal
{

	private readonly confirmed = new JournalEntries()
	private readonly pending   = new Map<string, Transaction>()
	private sorted?            : readonly Transaction[]

	add(transaction: Transaction, shared = false): boolean
	{
		if (shared) {
			if (this.pending.has(transaction.id)) {
				this.confirm(transaction)
				return false
			}
			if (!this.confirmed.add(transaction)) return false
		}
		else {
			if (this.get(transaction.id)) return false
			this.pending.set(transaction.id, transaction)
		}
		this.sorted = undefined
		return true
	}

	confirm(transaction: Pick<Transaction, 'id' | 'proof' | 'user'>): void
	{
		const earlier = this.get(transaction.id)
		if (!earlier) return

		earlier.proof = transaction.proof
		earlier.user  = transaction.user
		if (this.pending.delete(earlier.id)) {
			this.confirmed.add(earlier)
			this.sorted = undefined
		}
	}

	confirmCanonical(transaction: Transaction): void
	{
		if (this.pending.delete(transaction.id)) {
			this.confirmed.add(transaction)
			this.sorted = undefined
		}
	}

	correct(offset: number): void
	{
		for (const transaction of this.confirmed.values()) {
			transaction.timestamp += offset
		}
		for (const transaction of this.pending.values()) {
			transaction.timestamp += offset
		}
		this.sorted = undefined
	}

	discardPending(transaction: Transaction): void
	{
		if ((transaction.type === 'field') && fieldUpdate(transaction.data) && this.pending.delete(transaction.id)) {
			this.sorted = undefined
		}
	}

	get(id: string): Transaction | undefined
	{
		return this.confirmed.get(id) ?? this.pending.get(id)
	}

	ids(): string[]
	{
		return [...this.confirmed.ids()]
	}

	transactions(): readonly Transaction[]
	{
		return this.sorted ??= [...this.confirmed.values(), ...this.pending.values()].sort(compareTransactions)
	}

}
