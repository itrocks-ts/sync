import { randomUUID }         from 'node:crypto'

import { mapServerPresence }  from '../shared/presence-wire.js'
import { writePresenceField } from '../shared/presence-wire.js'
import type { ClientMessage } from '../shared/protocol.js'
import { PERSONAL }           from '../shared/protocol.js'
import type { User }          from '../shared/protocol.js'
import { sameCursor }         from '../shared/protocol.js'
import { sameRange }          from '../shared/protocol.js'
import { broadcast }          from './broadcast.js'
import { pong }               from './clock.js'
import type { Connection }    from './connection.js'
import type { ServerSocket }  from './connection.js'
import { isUser }             from './messages.js'
import { readClientMessage }  from './messages.js'
import { presence }           from './participants.js'
import type { ReplaySecret }  from './receipts.js'
import { recover }            from './recovery.js'
import type { Sessions }      from './sessions.js'
import type { Transactions }  from './transactions.js'

type Awaitable<T> = T | Promise<T>

export type JournalObserver = (session: string, stored: number) => void

export interface SessionAccess<Request>
{
	request: Request
	session: string
	user:    User
}

export interface SyncOptions<Request>
{
	authorizeSession?(access: SessionAccess<Request>): Awaitable<boolean>
	getUser(request: Request): Awaitable<User | null | undefined>
	onJournal?: JournalObserver
	replaySecret?: ReplaySecret
}

export interface SyncServer<Request>
{
	close(): void
	connect(socket: ServerSocket, request: Request): void
}

export class SyncEngine<Request> implements SyncServer<Request>
{

	private closed = false
	private readonly connections = new Set<() => void>()

	constructor(
		private readonly options:      SyncOptions<Request>,
		private readonly sessions:     Sessions,
		private readonly transactions: Transactions
	) {}

	close()
	{
		this.closed = true

		for (const close of this.connections) {
			close()
		}
		this.sessions.clear()
	}

	connect(socket: ServerSocket, request: Request)
	{
		if (this.closed) {
			socket.close(1001, 'Sync server is closed')
			return
		}

		let personalPrefix     = ''
		let structuredPresence = false
		const connection: Connection = {
			client: randomUUID(),
			closed: false,
			sessions: new Set(),
			send(message) {
				if (connection.closed) return
				try {
					if (personalPrefix && ('session' in message) && message.session.startsWith(personalPrefix)) {
						message = { ...message, session: PERSONAL + message.session.slice(personalPrefix.length) }
					}
					const wire = structuredPresence
						? mapServerPresence(message, writePresenceField)
						: message
					socket.send(JSON.stringify(wire))
				}
				catch {
					queueMicrotask(() => close(1011, 'Sync send failed'))
				}
			}
		}
		const disconnect = () => {
			if (connection.closed) return
			connection.closed = true
			this.connections.delete(shutdown)
			for (const id of connection.sessions) {
				this.leave(connection, id)
			}
		}
		const close = (code: number, reason: string) => {
			if (connection.closed) return
			disconnect()
			socket.close(code, reason)
		}
		const shutdown = () => close(1001, 'Sync server is closed')

		this.connections.add(shutdown)
		socket.onClose(disconnect)

		const authenticated = Promise.resolve().then(() => this.options.getUser(request)).then(identified => {
			if (connection.closed) return

			if (!isUser(identified)) {
				close(1008, 'Sync authentication required')
				return
			}

			const user = { id: identified.id, name: identified.name }

			personalPrefix = PERSONAL + JSON.stringify(user.id) + ':'
			connection.send({
				client:             connection.client,
				personalFields:     true,
				structuredPresence: true,
				type:               'hello',
				user
			})
			return user
		}).catch(() => {
			close(1008, 'Sync authentication failed')
		})
		let queue = Promise.resolve()

		socket.onMessage(data => {
			if (connection.closed) return

			const message = readClientMessage(data)

			if (!message) return

			queue = queue.then(async () => {
				const user = await authenticated

				if (user && !connection.closed) {
					if ((message.type === 'join') && message.structuredPresence) {
						structuredPresence = true
					}
					await this.receive(connection, message, request, user, personalPrefix)
				}
			}).catch(() => close(1011, 'Sync message failed'))
			return queue
		})
	}

	private async join(connection: Connection, id: string, known: string[], request: Request, user: User, base: string)
	{
		const alreadyJoined = connection.sessions.has(id)

		if (!alreadyJoined && this.options.authorizeSession) {
			let allowed = false

			try {
				allowed = await this.options.authorizeSession({ request, session: base, user })
			}
			catch {
				// Give failed access checks the same response as a refused request.
			}

			if (connection.closed) return
			if (!allowed) {
				connection.send({ type: 'denied', session: id })
				return
			}
		}

		const session = this.sessions.open(id)

		if (!alreadyJoined) {
			session.participants.set(connection.client, {
				presence: { client: connection.client, field: null, user },
				send: connection.send
			})
			connection.sessions.add(id)
		}

		connection.send(recover(id, session.journal, known))
		if (!alreadyJoined && !connection.closed) {
			broadcast(session.participants, presence(id, session.participants))
		}
	}

	private leave(connection: Connection, id: string)
	{
		const session = this.sessions.get(id)

		if (!session || !session.participants.delete(connection.client)) return

		connection.sessions.delete(id)
		this.sessions.removeIfEmpty(session)
		if (!this.closed) {
			broadcast(session.participants, presence(id, session.participants))
		}
	}

	private async receive(
		connection: Connection, message: ClientMessage, request: Request, user: User, personalPrefix: string
	) {
		if (message.type === 'ping') {
			connection.send(pong(message.sent))
			return
		}

		// Scope every operation by the authenticated account, including detached writes and replay.
		const personal = message.session.startsWith(PERSONAL)
		const base     = personal
			? message.session.slice(PERSONAL.length)
			: message.session
		const id = personal
			? (personalPrefix + base)
			: base

		if (message.type === 'join') {
			await this.join(connection, id, message.known, request, user, base)
			return
		}

		if (message.type === 'leave') {
			this.leave(connection, id)
			return
		}

		const session = this.sessions.get(id)
		const member  = session?.participants.get(connection.client)

		if (!session || !member) return

		if (message.type === 'push') {
			this.transactions.push(session, connection, user, message)
			return
		}
		if (message.type === 'cursor') {
			const { position } = message
			if (sameCursor(member.presence.cursor, position)) return
			if (position) {
				member.presence.cursor = position
			}
			else {
				delete member.presence.cursor
			}
			const { client } = connection
			broadcast(session.participants, { type: 'cursor', session: id, client, position }, client)
			return
		}
		if (message.type === 'range') {
			const { selection } = message
			if (sameRange(member.presence.range, selection)) return
			if (selection) {
				member.presence.range = selection
			}
			else {
				delete member.presence.range
			}
			const { client } = connection
			broadcast(session.participants, { type: 'range', session: id, client, selection }, client)
			return
		}
		if (member.presence.field !== message.field) {
			member.presence.field = message.field
			broadcast(session.participants, presence(id, session.participants))
		}
	}

}
