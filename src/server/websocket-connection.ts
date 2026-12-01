import { WebSocket }       from 'ws'

import type { ReceiveMessage } from './connection.js'
import type { SyncServer } from './server.js'

export interface SocketTraffic
{
	disconnect(forward: () => void): void
	receive(message: string | undefined, bytes: number, forward: ReceiveMessage): void
	send(message: string): void
}

const heartbeatInterval = 30_000

export function connectWebSocket<Request>(
	server: SyncServer<Request>, socket: WebSocket, request: Request, traffic?: SocketTraffic
)
{
	let alive = true

	const heartbeat = setInterval(() => {
		if (!alive) {
			socket.terminate()
			return
		}
		if (socket.readyState === WebSocket.OPEN) {
			alive = false
			socket.ping()
		}
	}, heartbeatInterval).unref()

	socket.once('close', () => clearInterval(heartbeat))
	socket.on('error', () => socket.terminate())
	socket.on('pong', () => { alive = true })

	server.connect({
		close(code, reason) {
			socket.close(code, reason)
		},
		onClose(listener) {
			socket.once('close', () => {
				if (traffic) {
					traffic.disconnect(listener)
				}
				else {
					listener()
				}
			})
		},
		onMessage(listener) {
			socket.on('message', (data, binary) => {
				const message = binary ? undefined : data.toString()
				if (traffic) {
					const bytes = Array.isArray(data)
						? data.reduce((size, buffer) => size + buffer.byteLength, 0)
						: data.byteLength
					traffic.receive(message, bytes, listener)
				}
				else if (message !== undefined) {
					listener(message)
				}
			})
		},
		send(message) {
			if (socket.readyState === WebSocket.OPEN) {
				socket.send(message)
				traffic?.send(message)
			}
		}
	}, request)
}
