import { WebSocket }       from 'ws'

import type { SyncServer } from './server.js'

const heartbeatInterval = 30_000

export function connectWebSocket<Request>(server: SyncServer<Request>, socket: WebSocket, request: Request)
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
			socket.once('close', listener)
		},
		onMessage(listener) {
			socket.on('message', (data, binary) => {
				if (!binary) {
					listener(data.toString())
				}
			})
		},
		send(message) {
			if (socket.readyState === WebSocket.OPEN) {
				socket.send(message)
			}
		}
	}, request)
}
