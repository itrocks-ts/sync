import type { IncomingMessage } from 'node:http'
import type { Server }          from 'node:http'
import type { Server as HttpsServer } from 'node:https'
import type { Duplex }          from 'node:stream'
import { WebSocketServer }      from 'ws'

import { DEFAULT_PATH }         from '../shared/protocol.js'
import { createSyncServer }     from './configuration.js'
import type { SyncOptions }     from './server.js'
import { connectWebSocket }     from './websocket-connection.js'

export interface WebSocketSyncOptions extends SyncOptions<IncomingMessage>
{
	path?:  string
	server: Server | HttpsServer
}

export function sync({ path = DEFAULT_PATH, server, ...options }: WebSocketSyncOptions)
{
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

		sockets.handleUpgrade(request, socket, head, connection => connectWebSocket(core, connection, request))
	}

	server.on('upgrade', upgrade)
	server.once('close', close)

	return { close }
}
