import { createReadStream }     from 'node:fs'
import { stat }                 from 'node:fs/promises'
import { createServer }         from 'node:http'
import type { IncomingMessage } from 'node:http'
import type { Server }          from 'node:http'
import type { ServerResponse }  from 'node:http'
import type { Socket }          from 'node:net'
import { dirname }              from 'node:path'
import { extname }              from 'node:path'
import { resolve }              from 'node:path'
import { sep }                  from 'node:path'
import type { Duplex }          from 'node:stream'
import { fileURLToPath }        from 'node:url'
import { WebSocketServer }      from 'ws'

import { createStandaloneServer } from '../../dist/server/standalone.js'
import { DEFAULT_PATH }         from '../../dist/shared/protocol.js'
import { launchDemo }           from './launch.js'
import { demoPerson }           from './people.js'
import type { RuntimeSnapshot } from './runtime-state.js'
import { DemoTraffic }          from './traffic-server.js'

interface DemoServerOptions
{
	runtime?: () => RuntimeSnapshot | Promise<RuntimeSnapshot>
	separateWebSocket?: boolean
}

const dependencies = /^\/node_modules\/@itrocks\/(contenteditable|edit-components|plugin|table)\/[\w/-]+\.(css|js|svg)$/
const dist = dirname(fileURLToPath(import.meta.url))
const root = resolve(dist, '../..')
const types: Record<string, string | undefined> = {
	'.css': 'text/css',
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.svg': 'image/svg+xml'
}

const index     = resolve(dist, '../index.html')
const prism     = resolve(root, 'node_modules/prismjs/prism.js')
const prismJson = 'node_modules/prismjs/components/prism-json.min.js'
const assets    = new Map([
	['/', index],
	['/assets/prism.js', prism],
	['/demo/', index],
	['/demo/index.html', index],
	['/index.html', index],
	['/' + prismJson, resolve(root, prismJson)],
	['/node_modules/prismjs/prism.js', prism]
])
for (const file of [
	'client-code.js', 'client.html', 'copy.js', 'dashboard-settings.js', 'dashboard.css', 'dashboard.js',
	'demo.css', 'demo.js', 'element.js', 'example.html', 'network-button.css', 'network-button.js', 'network-control.js',
	'panel-focus.js', 'panel-settings.js', 'people.js', 'plugin-options.js', 'preferences.js', 'runtime.js', 'scroll-fade.js',
	'server-code.js', 'server-view.html', 'server-view.js', 'traffic-diagram.js', 'traffic-log.js', 'traffic-view.js',
	'traffic.js',
	'window-tabs.js'
]) {
	const path = resolve(dist, file)
	assets.set('/' + file, path)
	assets.set('/demo/' + file, path)
	assets.set('/demo/dist/' + file, path)
	assets.set('/dist/' + file, path)
}

function allowStatusOrigin(request: IncomingMessage, response: ServerResponse)
{
	const origin = request.headers.origin
	if (origin && /^http:\/\/((?:[a-z0-9-]+\.)*localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/.test(origin)) {
		response.setHeader('Access-Control-Allow-Origin', origin)
	}
	response.setHeader('Vary', 'Origin')
}

function sendStatus(request: IncomingMessage, response: ServerResponse, data: unknown)
{
	allowStatusOrigin(request, response)
	response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' })
		.end(request.method === 'HEAD' ? undefined : JSON.stringify(data))
}

export function createDemoServer({ runtime, separateWebSocket }: DemoServerOptions = {})
{
	const rooms   = new Map<string, Map<Socket, string>>()
	const traffic = new DemoTraffic()
	const server = createServer(async (request, response) => {
		const url         = new URL(request.url ?? '/', 'http://localhost')
		const room        = url.searchParams.get('room')
		const status      = ['/server-status', '/demo/server-status'].includes(url.pathname)
		const trafficMode = url.searchParams.get('traffic')
		if (status && (trafficMode === 'reset')) {
			allowStatusOrigin(request, response)
			if (request.method !== 'POST') {
				response.writeHead(405, { Allow: 'POST' }).end()
				return
			}
			if (!room || !/^[a-f0-9]{32}$/.test(room)) {
				response.writeHead(400).end()
				return
			}
			traffic.resetCounters(room)
			response.writeHead(204, { 'Cache-Control': 'no-store' }).end()
			return
		}
		if ((request.method !== 'GET') && (request.method !== 'HEAD')) {
			response.writeHead(405, { Allow: 'GET, HEAD' }).end()
			return
		}

		if (['/server-runtime', '/demo/server-runtime'].includes(url.pathname)) {
			const snapshot = runtime
				? await runtime()
				: { observedAt: Date.now(), managed: false, reference: null, servers: [] }
			sendStatus(request, response, snapshot)
			return
		}

		if (status) {
			if (trafficMode === '1') {
				if (!room || !/^[a-f0-9]{32}$/.test(room)) {
					response.writeHead(400).end()
					return
				}
				allowStatusOrigin(request, response)
				traffic.watch(room, request, response)
				return
			}
			const clients = room ? [...(rooms.get(room)?.values() ?? [])] : []
			sendStatus(request, response, { clients })
			return
		}

		const asset = assets.get(url.pathname)
		const path  = asset ?? resolve(root, '.' + url.pathname)
		const type  = types[extname(path)]
		const demoDependency = dependencies.test(url.pathname)
		if (!asset && !demoDependency && (!path.startsWith(resolve(root, 'dist') + sep) || !type)) {
			response.writeHead(404).end('Not found')
			return
		}

		const file = await stat(path).catch(() => undefined)
		if (!file?.isFile()) {
			response.writeHead(404).end('Not found')
			return
		}
		response.writeHead(200, {
			'Cache-Control': 'no-store',
			'Content-Length': file.size,
			'Content-Type': type + '; charset=utf-8'
		})
		if (request.method === 'HEAD') {
			response.end()
			return
		}
		const content = createReadStream(path)
		content.on('error', () => response.destroy())
		response.on('close', () => content.destroy())
		content.pipe(response)
	})
	const sync = createStandaloneServer({
		authorizeSession({ request, session, user }) {
			const room = new URL(request.url ?? '/', 'http://localhost').searchParams.get('room')
			if (room === null) {
				return !session.startsWith('demo:')
			}
			if (!/^[a-f0-9]{32}$/.test(room) || (session !== 'demo:' + room)) return false

			const clients = rooms.get(room) ?? new Map<Socket, string>()
			const socket  = request.socket
			rooms.set(room, clients)
			if (!clients.has(socket)) {
				clients.set(socket, user.name)
				socket.once('close', () => {
					clients.delete(socket)
					if (!clients.size) {
						rooms.delete(room)
					}
				})
			}
			return true
		},
		getUser(request) {
			const id = new URL(request.url ?? '/', 'http://localhost').searchParams.get('person') ?? 'alex'
			const name = demoPerson(id)
			return name ? { id, name } : undefined
		},
		onJournal: (session, stored) => traffic.updateJournal(session, stored),
		onTraffic: traffic.observe
	})
	const controls  = new WebSocketServer({ maxPayload: 2048, noServer: true })
	const websocket = separateWebSocket
		? createServer((_request, response) => response.writeHead(404).end())
		: server

	function upgrade(this: Server, request: IncomingMessage, socket: Duplex, head: Buffer)
	{
		const url = new URL(request.url ?? '/', 'http://localhost')
		if (url.pathname !== DEFAULT_PATH) {
			if (this.listenerCount('upgrade') === 1) {
				socket.destroy()
			}
			return
		}
		if (url.searchParams.get('network') === '1') {
			const dashboard = url.searchParams.get('dashboard')
			const room      = url.searchParams.get('room')
			if (!room || !/^[a-f0-9]{32}$/.test(room) || !dashboard || !/^[a-f0-9]{32}$/.test(dashboard)) {
				socket.destroy()
				return
			}
			controls.handleUpgrade(request, socket, head, control => traffic.controlNetwork(room, dashboard, control))
			return
		}
		if (!traffic.acceptUpgrade(url)) {
			socket.destroy()
			return
		}
		sync.server.emit('upgrade', request, socket, head)
	}

	function close()
	{
		websocket.off('upgrade', upgrade)
		websocket.off('close', close)
		if (separateWebSocket) {
			server.off('upgrade', upgrade)
		}
		sync.close()
		for (const control of controls.clients) {
			control.terminate()
		}
		controls.close()
	}

	websocket.on('upgrade', upgrade)
	websocket.once('close', close)
	if (separateWebSocket) {
		server.on('upgrade', upgrade)
	}
	return { server, collaboration: { server: websocket, close }, websocket }
}

if (process.argv[1] && (resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
	await launchDemo(createDemoServer, root, dist)
}
