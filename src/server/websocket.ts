import { AsyncLocalStorage }    from 'node:async_hooks'
import type { IncomingMessage } from 'node:http'
import type { Server }          from 'node:http'
import type { Server as HttpsServer } from 'node:https'
import type { Duplex }          from 'node:stream'
import { WebSocketServer }      from 'ws'

import { DEFAULT_PATH }         from '../shared/protocol.js'
import { createSyncServer }     from './configuration.js'
import type { SyncOptions }     from './server.js'
import { connectWebSocket }     from './websocket-connection.js'
import type { SocketTraffic }   from './websocket-connection.js'

type TrafficEvent = 'connect' | 'disconnect' | 'incoming' | 'outgoing'

interface TrafficOrigin
{
	done: Promise<void>
	id: number
	request: IncomingMessage
}

export interface WebSocketSyncOptions extends SyncOptions<IncomingMessage>
{
	onTraffic?(
		request: IncomingMessage, event: TrafficEvent, origin?: TrafficOrigin, message?: string, bytes?: number
	): void
	path?: string
	server: Server | HttpsServer
}

function observeTraffic(onTraffic: NonNullable<WebSocketSyncOptions['onTraffic']>)
{
	const current = new AsyncLocalStorage<TrafficOrigin>()
	let   next    = 0

	return (request: IncomingMessage): SocketTraffic => {
		function report(event: TrafficEvent, origin?: TrafficOrigin, message?: string, bytes?: number)
		{
			try {
				onTraffic(request, event, origin, message, bytes)
			}
			catch {
				// Observing traffic must not interrupt delivery.
			}
		}

		report('connect')
		return {
			disconnect(forward) {
				report('disconnect')
				current.exit(forward)
			},
			receive(message, bytes, forward) {
				let complete!: () => void
				const done = new Promise<void>(resolve => { complete = resolve })
				const origin = { done, id: ++ next, request }
				report('incoming', origin, message, bytes)
				// Keep the originating message through the server's async receive queue and broadcasts.
				if (message !== undefined) {
					void Promise.resolve(current.run(origin, forward, message)).then(complete, complete)
				}
				else {
					complete()
				}
			},
			send(message) {
				report('outgoing', current.getStore(), message, Buffer.byteLength(message))
			}
		}
	}
}

export function sync({ onTraffic, path = DEFAULT_PATH, server, ...options }: WebSocketSyncOptions)
{
	const observe = onTraffic && observeTraffic(onTraffic)
	const core    = createSyncServer(options)
	const sockets = new WebSocketServer({ noServer: true })

	function close()
	{
		server.off('upgrade', upgrade)
		server.off('close', close)
		core.close()
		sockets.close()
	}

	function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer)
	{
		if (request.url?.split('?', 1)[0] !== path) {
			if (server.listenerCount('upgrade') === 1) {
				socket.destroy()
			}
			return
		}

		sockets.handleUpgrade(request, socket, head, connection => {
			connectWebSocket(core, connection, request, observe?.(request))
		})
	}

	server.on('upgrade', upgrade)
	server.once('close', close)

	return { close }
}
