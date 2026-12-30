import { mapServerPresence }   from '../shared/presence-wire.js'
import { readPresenceField }   from '../shared/presence-wire.js'
import { wireClientPresence }  from '../shared/presence-wire.js'
import type { WireField }      from '../shared/presence-wire.js'
import type { ClientMessage } from '../shared/protocol.js'
import type { ServerMessage } from '../shared/protocol.js'
import type { Clock }         from './clock.js'

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'
type Hello = Extract<ServerMessage, { type: 'hello' }>

export class Transport
{

	private closed     = false
	private heartbeat? : ReturnType<typeof setInterval>
	private pending    = new Map<() => void, number>()
	private readyTimer?: ReturnType<typeof setTimeout>
	private retryTimer?: ReturnType<typeof setTimeout>
	private socket?    : WebSocket
	private status?    : ConnectionStatus
	private structuredPresence = false
	private tries      = 0

	constructor(
		private url: string,
		private clock: Clock,
		private onMessage: (message: ServerMessage) => void,
		private onStatus: (status: ConnectionStatus) => void
	) {}

	close(): void
	{
		this.closed = true
		this.clearTimers()
		this.socket?.close()
		this.socket = undefined
		this.setStatus('disconnected')
	}

	connect(): void
	{
		if (this.closed || this.socket) return
		this.setStatus('connecting')
		const socket = new WebSocket(this.url)
		let   hello: Hello | undefined
		let   probes = 0
		let   lastPong = this.clock.local()
		this.socket = socket
		this.structuredPresence = false

		const ping = () => this.send({ type: 'ping', sent: this.clock.local() })
		const ready = () => {
			if (!hello || (this.status === 'connected') || (this.socket !== socket)) return
			clearTimeout(this.readyTimer)
			if (this.tries) {
				console.log(
					'%c[@itrocks/sync] Websocket connection restored.',
					'color: #14532d; background-color: #dcfce7; padding: 2px 5px'
				)
			}
			this.tries = 0
			this.setStatus('connected')
			if (this.socket === socket) {
				this.onMessage(hello)
			}
		}
		this.readyTimer = setTimeout(() => socket.close(), 10_000)
		socket.addEventListener('message', event => {
			if (this.socket !== socket) return
			const message = decode(event.data)
			if (!message) return
			if (message.type === 'hello') {
				if (hello) return
				hello = message
				this.structuredPresence = message.structuredPresence === true
				lastPong = this.clock.local()
				for (let index = 0; index < 3; index ++) {
					ping()
				}
				clearTimeout(this.readyTimer)
				this.readyTimer = setTimeout(ready, 250)
				this.heartbeat = setInterval(() => {
					if ((this.clock.local() - lastPong) > 90_000) {
						socket.close()
						return
					}
					ping()
				}, 30_000)
				return
			}
			if (message.type === 'pong') {
				lastPong = this.clock.local()
				this.clock.measure(message.sent, message.time, lastPong)
				for (const [done, sent] of this.pending) {
					if (sent > message.sent) continue
					this.pending.delete(done)
					done()
				}
				probes ++
				if (probes >= 3) {
					ready()
				}
				return
			}
			this.onMessage(message)
		})
		socket.addEventListener('close', () => {
			if (this.socket !== socket) return
			this.socket = undefined
			this.clearTimers()
			this.setStatus('disconnected')
			if (this.closed) return
			const wait = Math.min(250 * (2 ** this.tries), 5000)
			this.tries ++
			this.retryTimer = setTimeout(() => this.connect(), wait)
		})
	}

	// The server processes messages in order. A pong follows any ACK for the preceding writes.
	probe(done: () => void): void
	{
		const sent = this.clock.local()
		if (this.send({ type: 'ping', sent })) {
			this.pending.set(done, sent)
		}
	}

	send(message: ClientMessage): boolean
	{
		if (!this.socket || (this.socket.readyState !== WebSocket.OPEN)) return false
		this.socket.send(JSON.stringify(this.structuredPresence ? wireClientPresence(message) : message))
		return true
	}

	private clearTimers(): void
	{
		this.pending.clear()
		clearInterval(this.heartbeat)
		clearTimeout(this.readyTimer)
		clearTimeout(this.retryTimer)
	}

	private setStatus(status: ConnectionStatus): void
	{
		if (this.status === status) return
		this.status = status
		this.onStatus(status)
	}

}

function decode(text: unknown): ServerMessage | undefined
{
	if (typeof text !== 'string') return
	try {
		const message = JSON.parse(text) as ServerMessage<WireField> | null
		if (message && (typeof message.type === 'string')) {
			return mapServerPresence(message, readPresenceField)
		}
	}
	catch {
		return
	}
}
