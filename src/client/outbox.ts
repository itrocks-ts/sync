import type { Transaction } from '../shared/protocol.js'

interface Outstanding
{
	key?  : string
	retry : number
	tx    : Transaction
}

interface Waiting
{
	due : number
	tx  : Transaction
}

const RETRY = 3000

export class Outbox
{

	private deferred    = new Map<string, Waiting>()
	private outstanding = new Map<string, Outstanding>()

	constructor(private delay: number)
	{}

	acknowledge(ids: readonly string[]): void
	{
		for (const id of ids) {
			this.outstanding.delete(id)
		}
	}

	get(id: string): Transaction | undefined
	{
		return this.outstanding.get(id)?.tx
	}

	get empty(): boolean
	{
		return !this.deferred.size && !this.outstanding.size
	}

	ids(): string[]
	{
		return [...this.outstanding.keys()]
	}

	plan(transaction: Transaction, now: number, key?: string): Transaction | undefined
	{
		if (key !== undefined) {
			const previous = this.deferred.get(key)
			this.deferred.set(key, { due: now + this.delay, tx: transaction })
			return previous?.tx
		}
		this.outstanding.set(transaction.id, { retry: now, tx: transaction })
	}

	pump(now: number, send: (transactions: Transaction[]) => boolean, prepare?: (tx: Transaction) => void): number
	{
		const active = new Set([...this.outstanding.values()].map(entry => entry.key))
		for (const [key, waiting] of this.deferred) {
			if (waiting.due > now) continue
			if (active.has(key)) {
				waiting.due = now + Math.max(this.delay, 10)
				continue
			}
			prepare?.(waiting.tx)
			this.outstanding.set(waiting.tx.id, { key, retry: now, tx: waiting.tx })
			this.deferred.delete(key)
		}
		const ready = [...this.outstanding.values()].filter(entry => entry.retry <= now)
		for (let index = 0; index < ready.length; index += 100) {
			const chunk = ready.slice(index, index + 100)
			if (!send(chunk.map(entry => entry.tx))) break
			for (const entry of chunk) {
				entry.retry = now + RETRY
			}
		}
		let next = Infinity
		for (const waiting of this.deferred.values()) {
			next = Math.min(next, waiting.due)
		}
		for (const entry of this.outstanding.values()) {
			next = Math.min(next, entry.retry)
		}
		return next
	}

	resume(now: number): void
	{
		for (const entry of this.outstanding.values()) {
			entry.retry = now
		}
	}

	transactions(): Transaction[]
	{
		return [...this.outstanding.values()].map(entry => entry.tx)
			.concat([...this.deferred.values()].map(waiting => waiting.tx))
	}

}
