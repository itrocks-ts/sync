import { randomUUID }               from 'node:crypto'
import { createServer }             from 'node:http'
import type { Server }              from 'node:http'

import { sync }                     from './websocket.js'
import type { WebSocketSyncOptions } from './websocket.js'

export interface StandaloneSyncOptions extends Omit<Partial<WebSocketSyncOptions>, 'server'>
{
	server?: Server
}

export function createStandaloneServer({
	server = createServer((_request, response) => response.writeHead(404).end()),
	getUser,
	...options
}: StandaloneSyncOptions = {})
{
	let guests = 0
	const { close } = sync({
		...options,
		server,
		getUser: getUser ?? (() => ({ id: randomUUID(), name: 'Guest ' + (++ guests) }))
	})

	return { server, close }
}
