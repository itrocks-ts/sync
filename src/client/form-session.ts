import type { ClientMessage }     from '../shared/protocol.js'
import type { CursorPosition }    from '../shared/protocol.js'
import type { Participant }       from '../shared/protocol.js'
import { PERSONAL }               from '../shared/protocol.js'
import type { RangeSelection }    from '../shared/protocol.js'
import type { ServerMessage }     from '../shared/protocol.js'
import type { Transaction }       from '../shared/protocol.js'
import type { User }              from '../shared/protocol.js'
import { compareTransactions }    from '../shared/protocol.js'
import { sameCursor }             from '../shared/protocol.js'
import { sameRange }              from '../shared/protocol.js'
import type { Clock }             from './clock.js'
import type { CollectionOptions } from './collections.js'
import type { InputPairOptions }  from './field-address.js'
import { newId }                  from './identity.js'
import { Journal }                from './journal.js'
import { FormLifecycle }          from './lifecycle.js'
import { Outbox }                 from './outbox.js'
import type { Plugin }            from './plugin.js'

interface Services
{
	client      : string
	clock       : Clock
	collections : readonly CollectionOptions[]
	debounce    : number
	ignore?     : string
	inputPairs? : string | InputPairOptions
	plugins     : readonly Plugin[]

	probe(done: () => void): void
	retired(): void
	send(message: ClientMessage): boolean
	user(): User | undefined
}

type Ack     = Extract<Message, { type: 'ack' }>
type Message = Extract<ServerMessage, { session: string }>

export class FormSession
{

	private connection? : string
	private field       : string | null = null
	private journal?    : Journal
	private lifecycle?  : FormLifecycle
	private outbox      : Outbox
	private position    : CursorPosition | null = null
	private ready       = false
	private retired     = false
	private selection   : RangeSelection | null = null
	private shared      = false
	private timer?      : ReturnType<typeof setTimeout>

	constructor(private session: string, private services: Services)
	{
		this.outbox = new Outbox(services.debounce, ids => {
			services.probe(() => {
				if (!this.ready || this.retired) return
				this.outbox.resume(performance.now(), ids)
				this.pump()
			})
		})
	}

	attach(form: HTMLFormElement, connection?: string): void
	{
		const { client, collections, ignore, inputPairs, plugins, user } = this.services
		const journal = new Journal()
		const entries = this.outbox.transactions().sort(compareTransactions)
		for (const transaction of entries) {
			journal.add(transaction)
		}
		this.journal   = journal
		this.lifecycle = new FormLifecycle(
			form, client, collections, plugins, journal,
			(type, data, key) => this.publish(type, data, key),
			field             => this.focus(field),
			position          => this.cursor(position),
			selection         => this.range(selection),
			user, ignore, inputPairs, this.session.startsWith(PERSONAL)
		)
		if (entries.length) {
			this.lifecycle.receive(entries)
		}
		if (connection) {
			this.join(connection)
		}
	}

	correct(offset: number): void
	{
		if (this.journal) {
			this.journal.correct(offset)
			return
		}
		for (const transaction of this.outbox.transactions()) {
			transaction.timestamp += offset
		}
	}

	detach(): void
	{
		this.lifecycle?.destroy()
		this.lifecycle = undefined
		this.journal   = undefined
		this.focus(null)
		this.cursor(null)
		this.range(null)
		this.outbox.resume(performance.now())
		this.pump()
	}

	disconnect(): void
	{
		clearTimeout(this.timer)
		this.connection = undefined
		this.ready      = false
		this.shared     = false
		this.lifecycle?.presence([])
	}

	dispose(): void
	{
		this.retired = true
		this.lifecycle?.destroy()
		this.lifecycle = undefined
		this.journal   = undefined
		this.disconnect()
	}

	join(connection: string): void
	{
		this.connection = connection
		this.ready      = false
		const known     = new Set(this.journal?.ids())
		for (const id of this.outbox.ids()) {
			known.add(id)
		}
		this.services.send({ type: 'join', session: this.session, known: [...known] })
	}

	receive(message: Message): void
	{
		const journal = this.journal
		switch (message.type) {
			case 'ack':
				this.acknowledge(message)
				this.lifecycle?.changed()
				this.pump()
				break
			case 'denied':
				this.disconnect()
				break
			case 'history': {
				this.receiveTransactions(message.transactions, true)
				const now = performance.now()
				this.outbox.resume(now)
				for (const id of message.missing) {
					if (this.outbox.get(id)) continue
					const previous = journal?.get(id)
					if (previous) {
						this.outbox.plan(previous, now)
					}
				}
				this.ready = true
				this.lifecycle?.changed()
				this.pump()
				break
			}
			case 'presence':
				this.updateSharing(message.participants)
				this.lifecycle?.presence(message.participants, this.connection)
				break
			case 'cursor':
				this.lifecycle?.cursor(message.client, message.position)
				break
			case 'range':
				this.lifecycle?.range(message.client, message.selection)
				break
			case 'transactions':
				this.receiveTransactions(message.transactions, message.recovered)
				break
		}
	}

	private acknowledge({ receipts, transactions }: Ack): void
	{
		const journal = this.journal
		if (journal) {
			for (const [id, receipt] of Object.entries(receipts)) {
				if (receipt === null) {
					const transaction = journal.get(id)
					if (transaction) {
						journal.confirm(transaction)
					}
				}
				else {
					const [proof, user] = (typeof receipt === 'string') ? [receipt, this.services.user()] : receipt
					journal.confirm({ id, proof, user })
				}
			}
			for (const transaction of transactions ?? []) {
				journal.confirmCanonical(transaction)
			}
		}
		this.outbox.acknowledge([...Object.keys(receipts), ...(transactions?.map(({ id }) => id) ?? [])])
	}

	private cursor(position: CursorPosition | null): void
	{
		if (sameCursor(this.position, position)) return
		this.position = position
		if (this.ready && this.shared) {
			this.sendCursor()
		}
	}

	private sendCursor(): void
	{
		this.services.send({ type: 'cursor', session: this.session, position: this.position })
	}

	private range(selection: RangeSelection | null): void
	{
		if (sameRange(this.selection, selection)) return
		this.selection = selection
		if (this.ready && this.shared) {
			this.sendRange()
		}
	}

	private sendRange(): void
	{
		this.services.send({ type: 'range', session: this.session, selection: this.selection })
	}

	private focus(field: string | null, always = false): void
	{
		if (!always && (this.field === field)) return
		this.field = field
		if (this.ready && this.shared) {
			this.services.send({ type: 'focus', session: this.session, field })
		}
	}

	private publish(type: string, data: unknown, key?: string): Transaction
	{
		const transaction: Transaction = {
			id        : newId(),
			client    : this.services.client,
			timestamp : this.services.clock.now(),
			type,
			data
		}
		this.journal?.add(transaction)
		const replaced = this.outbox.plan(transaction, performance.now(), key)
		if (replaced) {
			this.journal?.discardPending(replaced)
		}
		this.pump()
		return transaction
	}

	private pump(): void
	{
		clearTimeout(this.timer)
		if (this.retired) return
		if (!this.lifecycle && this.outbox.empty) {
			this.retired = true
			if (this.connection) {
				this.services.send({ type: 'leave', session: this.session })
			}
			this.services.retired()
			return
		}
		// A detached form must finish delivery before it can leave the session.
		if (!this.ready || (this.lifecycle && !this.shared)) return
		const now  = performance.now()
		const next = this.outbox.pump(now, transactions => {
			const detached = this.lifecycle ? undefined : true
			return this.services.send({ type: 'push', session: this.session, transactions, detached })
		}, transaction => this.lifecycle?.prepare(transaction))
		if (next < Infinity) {
			this.timer = setTimeout(() => this.pump(), Math.max(1, Math.ceil(next - now)))
		}
	}

	private receiveTransactions(transactions: Transaction[], replay = false): void
	{
		if (!this.journal) return
		this.lifecycle?.drain()
		const journal = this.journal
		const fresh   = transactions.filter(transaction => journal.add(transaction, true))
			.filter(transaction => journal.get(transaction.id) === transaction)
			.sort(compareTransactions)
		if (fresh.length) {
			this.lifecycle?.receive(fresh, replay)
		}
	}

	private updateSharing(participants: readonly Participant[]): void
	{
		const shared = participants.length > 1
		if (this.shared === shared) return
		this.shared = shared
		if (!this.lifecycle || !this.ready) return
		if (!shared) {
			clearTimeout(this.timer)
			return
		}

		this.outbox.skipDebounce()
		this.pump()

		// The server may still have our focus and selection from the previous peer.
		const self = participants.find(participant => participant.client === this.connection)
		if (!sameCursor(this.position, self?.cursor)) {
			this.sendCursor()
		}
		if (!sameRange(this.selection, self?.range)) {
			this.sendRange()
		}
		if (this.field !== (self?.field ?? null)) {
			this.focus(this.field, true)
		}
	}

}
