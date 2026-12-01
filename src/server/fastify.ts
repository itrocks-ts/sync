import websocket                from '@fastify/websocket'
import type { FastifyInstance } from 'fastify'
import type { FastifyRequest }  from 'fastify'

import { DEFAULT_PATH }       from '../shared/protocol.js'
import { createSyncServer }   from './configuration.js'
import type { SyncOptions }   from './server.js'
import { connectWebSocket }   from './websocket-connection.js'

export interface FastifySyncOptions extends SyncOptions<FastifyRequest>
{
	path?:  string
	server: FastifyInstance
}

export function sync({ path = DEFAULT_PATH, server, ...options }: FastifySyncOptions)
{
	const core = createSyncServer(options)

	server.register(async scope => {
		if (!scope.hasDecorator('websocketServer')) {
			await scope.register(websocket)
		}

		scope.get(path, { websocket: true }, (socket, request) => connectWebSocket(core, socket, request))
		scope.addHook('onClose', async () => core.close())
	})

	return { close: () => core.close() }
}
