import assert           from 'node:assert/strict'
import { once }         from 'node:events'
import { createServer } from 'node:http'
import { test }         from 'node:test'
import websocket        from '@fastify/websocket'
import express          from 'express'
import fastify          from 'fastify'
import WebSocket        from 'ws'

import { sync as expressSync } from '../dist/server/express.js'
import { sync as fastifySync } from '../dist/server/fastify.js'

async function hello(t, url, name)
{
	const socket = new WebSocket(url, { headers: { 'x-user': name } })
	const first  = once(socket, 'message', { signal: AbortSignal.timeout(3000) })

	t.after(async () => {
		if (socket.readyState === WebSocket.CLOSED) return

		const closed = once(socket, 'close')

		socket.close()
		await closed
	})

	const [message] = await first

	return JSON.parse(message.toString())
}

test('Express shares its HTTP server with the configured WebSocket path', async t =>
{
	const app    = express()
	const server = createServer(app)

	app.get('/form', (_request, response) => response.send('Regular Express route'))

	const sync = expressSync({
		server,
		path: '/collaboration',
		getUser: request => ({ id: '52', name: request.headers['x-user'] })
	})

	server.listen(0, '127.0.0.1')
	await once(server, 'listening')

	t.after(async () => {
		sync.close()
		await new Promise(resolve => server.close(resolve))
	})

	const site = `127.0.0.1:${server.address().port}`

	assert.equal(await (await fetch(`http://${site}/form`)).text(), 'Regular Express route')

	const greeting = await hello(t, `ws://${site}/collaboration?parameter=true`, 'Alice')

	assert.equal(greeting.type, 'hello')
	assert.deepEqual(greeting.user, { id: '52', name: 'Alice' })
})

test('Fastify registers the WebSocket route with Fastify request hooks', async t =>
{
	const server = fastify()

	server.decorateRequest('syncUser', null)
	server.addHook('preValidation', async request => {
		request.syncUser = { id: '78', name: request.headers['x-user'] }
	})
	fastifySync({ server, getUser: request => request.syncUser })

	t.after(() => server.close())

	const address  = await server.listen({ port: 0, host: '127.0.0.1' })
	const greeting = await hello(t, new URL('/@itrocks/sync', address.replace(/^http/, 'ws')), 'Bob')

	assert.equal(greeting.type, 'hello')
	assert.deepEqual(greeting.user, { id: '78', name: 'Bob' })
})

test('Fastify uses the host WebSocket plugin when already installed', async t =>
{
	const server = fastify()

	await server.register(websocket)
	server.get('/other', { websocket: true }, socket => socket.send('another route'))
	fastifySync({
		server,
		path: '/collaboration',
		getUser: () => ({ id: '123', name: 'Alice' })
	})

	t.after(() => server.close())

	const address = await server.listen({ port: 0, host: '127.0.0.1' })
	const url     = address.replace(/^http/, 'ws')
	const other   = new WebSocket(new URL('/other', url))

	const [message] = await once(other, 'message', { signal: AbortSignal.timeout(3000) })

	assert.equal(message.toString(), 'another route')
	other.close()
	await once(other, 'close')

	const greeting = await hello(t, new URL('/collaboration', url), 'Alice')

	assert.deepEqual(greeting.user, { id: '123', name: 'Alice' })
})
