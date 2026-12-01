import { compareTransactions } from '../../../shared/protocol.js'
import type { Transaction } from '../../../shared/protocol.js'
import { addressKey } from '../../field-address.js'
import type { FieldAddress } from '../../field-address.js'
import type { FieldUpdate } from '../../field-address.js'

export type Write = FieldUpdate & { transaction: Transaction, initial: boolean }

export class FieldWrites
{

	private entries = new Map<string, Write>()
	private winners = new Map<string, Write>()
	private dirty   = new Set<string>()
	private version = -1

	constructor(private key: (address: FieldAddress) => string)
	{}

	add(update: FieldUpdate, transaction: Transaction, initial = false): Write
	{
		const address = addressKey(update.address)
		const logical = this.key(update.address)
		const old     = this.entries.get(address)
		const write   = { ...update, transaction, initial }
		this.dirty.add(logical)
		if (old && !wins(write, old)) return old

		this.entries.set(address, write)
		this.consider(logical, write)
		return write
	}

	refresh(version: number, redraw: boolean): string[]
	{
		if (this.version !== version) {
			this.version = version
			this.winners.clear()
			for (const write of this.entries.values()) {
				this.consider(this.key(write.address), write)
			}
			redraw = true
		}
		const changed = [...(redraw ? this.winners.keys() : this.dirty)]
		this.dirty.clear()
		return changed
	}

	winner(key: string): Write | undefined
	{
		return this.winners.get(key)
	}

	private consider(key: string, write: Write): void
	{
		const old = this.winners.get(key)
		if (!old || wins(write, old)) {
			this.winners.set(key, write)
		}
	}

}

function wins(write: Write, old: Write): boolean
{
	return (write.initial === old.initial)
		? compareTransactions(write.transaction, old.transaction) > 0
		: !write.initial
}
