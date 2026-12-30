import type { Transaction } from '../shared/protocol.js'

interface Outstanding
{
	key?  : string
	retry : number
	sent? : boolean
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

	constructor(private delay: number, private verify: (ids: string[]) => void) {}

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
			if ((waiting.due > now) || active.has(key)) continue
			prepare?.(waiting.tx)
			this.outstanding.set(waiting.tx.id, { key, retry: now, tx: waiting.tx })
			this.deferred.delete(key)
		}
		const expired: string[]      = []
		const ready:   Outstanding[] = []
		for (const entry of this.outstanding.values()) {
			if (entry.retry > now) continue
			if (entry.sent) {
				entry.retry = Infinity
				expired.push(entry.tx.id)
			}
			else {
				ready.push(entry)
			}
		}
		if (expired.length) {
			this.verify(expired)
		}
		for (let index = 0; index < ready.length; index += 100) {
			const chunk = ready.slice(index, index + 100)
			if (!send(chunk.map(entry => entry.tx))) break
			for (const entry of chunk) {
				entry.retry = now + RETRY
				entry.sent  = true
			}
		}
		let next = Infinity
		for (const [key, waiting] of this.deferred) {
			// The acknowledgement restarts the pump for this field.
			if (active.has(key)) continue
			next = Math.min(next, waiting.due)
		}
		for (const entry of this.outstanding.values()) {
			next = Math.min(next, entry.retry)
		}
		return next
	}

	resume(now: number, ids = this.ids()): void
	{
		for (const id of ids) {
			const entry = this.outstanding.get(id)
			if (!entry) continue
			entry.retry = now
			entry.sent  = false
		}
	}

	skipDebounce(): void
	{
		for (const waiting of this.deferred.values()) {
			waiting.due = 0
		}
	}

	transactions(): Transaction[]
	{
		return [...this.outstanding.values()].map(entry => entry.tx)
			.concat([...this.deferred.values()].map(waiting => waiting.tx))
	}

}
