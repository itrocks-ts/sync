import { createHash }                       from 'node:crypto'
import { randomUUID }                       from 'node:crypto'
import { mkdir }                            from 'node:fs/promises'
import { readFile }                         from 'node:fs/promises'
import { readdir }                          from 'node:fs/promises'
import { realpath }                         from 'node:fs/promises'
import { rename }                           from 'node:fs/promises'
import { writeFile }                        from 'node:fs/promises'
import type { Server as HttpServer }        from 'node:http'
import { createServer as createLock }       from 'node:net'
import type { ListenOptions }               from 'node:net'
import type { Server }                      from 'node:net'
import type { Socket }                      from 'node:net'
import { tmpdir }                           from 'node:os'
import { join }                             from 'node:path'
import { setTimeout as wait }               from 'node:timers/promises'

import type { RuntimeSnapshot }  from './runtime-state.js'
import type { ServerRecord }     from './runtime-state.js'
import type { createDemoServer } from './server.js'

interface DashboardAddress
{
	host: string
	port: number
}

interface SavedReference
{
	address: DashboardAddress
	websocketPort: number
}

const heartbeatInterval = 1000
const heartbeatExpiry   = 4000

function close(server: Server | HttpServer | undefined)
{
	if (!server?.listening) return
	return new Promise<void>(resolve => {
		server.close(() => resolve())
		if ('closeAllConnections' in server) {
			server.closeAllConnections()
		}
	})
}

function electionAddress(directory: string): ListenOptions
{
	const key = hash(directory)
	if (process.platform === 'linux') {
		return { path: '\0itrocks-sync-demo-' + key }
	}
	if (process.platform === 'win32') {
		return { path: '\\\\.\\pipe\\itrocks-sync-demo-' + key }
	}
	return { host: '127.0.0.1', port: 49152 + (parseInt(key.slice(0, 8), 16) % 16384) }
}

function hash(value: string)
{
	return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

function listen(server: Server, options: ListenOptions)
{
	return new Promise<void>((resolve, reject) => {
		function listening()
		{
			server.off('error', failed)
			resolve()
		}
		function failed(error: Error)
		{
			server.off('listening', listening)
			reject(error)
		}
		server.once('error', failed)
		server.once('listening', listening)
		server.listen(options)
	})
}

function listeningPort(server: HttpServer): number
{
	const address = server.address()
	if (!address || (typeof address === 'string')) {
		throw new Error('The demo server is not listening on a TCP port.')
	}
	return address.port
}

async function listenIfAvailable(server: Server, options: ListenOptions)
{
	try {
		await listen(server, options)
		return true
	}
	catch (error) {
		if ((error instanceof Error) && ('code' in error) && (error.code === 'EADDRINUSE')) return false
		throw error
	}
}

function publicURL(host: string, port: number)
{
	const name = ((host === '0.0.0.0') || (host === '::')) ? 'localhost' : host
	const url  = new URL('http://localhost/')
	url.hostname = name.includes(':') ? ('[' + name + ']') : name
	url.port = String(port)
	return url
}

async function readJSON<T>(path: string): Promise<T | undefined>
{
	try {
		return JSON.parse(await readFile(path, 'utf8'))
	}
	catch (error) {
		if ((error instanceof Error) && ('code' in error) && (error.code === 'ENOENT')) return
		throw error
	}
}

async function startDemo(
	create: () => ReturnType<typeof createDemoServer>, host: string, previousPort: number | undefined
)
{
	const first = create()
	await listen(first.websocket, { host, port: 0 })
	if (listeningPort(first.websocket) !== previousPort) return first

	const second = create()
	try {
		await listen(second.websocket, { host, port: 0 })
		return second
	}
	finally {
		await close(first.websocket)
	}
}

async function writeJSON(path: string, value: unknown, mode = 0o600)
{
	const pending = path + '.' + process.pid + '.tmp'
	await writeFile(pending, JSON.stringify(value), { mode })
	await rename(pending, path)
}

export async function launchDemo(create: typeof createDemoServer, root: string, dist: string)
{
	const host = process.env.HOST ?? '127.0.0.1'
	const port = Number(process.env.PORT ?? 3001)
	if (!Number.isInteger(port) || (port < 0) || (port > 65535)) {
		throw new RangeError('PORT must be between 0 and 65535')
	}

	const workspace = await realpath(root)
	const owner     = process.getuid?.() ?? process.env.USERNAME ?? ''
	const directory = process.env.SYNC_DEMO_STATE_DIR ?? join(tmpdir(), 'itrocks-sync-demo-' + hash(workspace + owner))
	await mkdir(directory, { recursive: true, mode: 0o700 })

	const election  = electionAddress(await realpath(directory))
	const leader    = createLock(socket => socket.destroy())
	const reference = join(directory, 'reference.json')
	const id        = randomUUID()
	const path      = join(directory, id + '.json')
	const startedAt = Date.now()
	const stopping  = new AbortController()
	const sockets   = new Set<Socket>()
	let   own: ServerRecord = { id, startedAt, heartbeat: startedAt, state: 'standby' }
	let   dashboard: HttpServer | undefined
	let   collaboration: ReturnType<typeof createDemoServer>['collaboration'] | undefined
	let   websocket: HttpServer | undefined
	let   standbyAddress: DashboardAddress | undefined
	let   reason = 'The demo launcher stopped.'

	const stop = (signal: string) => {
		reason = 'The demo launcher stopped (' + signal + ').'
		stopping.abort()
	}
	const onInterrupt = () => stop('SIGINT')
	const onTerminate = () => stop('SIGTERM')
	process.once('SIGINT', onInterrupt)
	process.once('SIGTERM', onTerminate)

	async function runtime(): Promise<RuntimeSnapshot>
	{
		const files = await readdir(directory)
		const records = await Promise.all(files.filter(name => /^[a-f0-9-]{36}\.json$/.test(name))
			.map(name => readJSON<ServerRecord>(join(directory, name))))
		const observedAt = Date.now()
		const servers = records.filter(record => !!record).map((record): ServerRecord => {
			if (record.state === 'stopped') return record
			if (((observedAt - record.heartbeat) > heartbeatExpiry) || ((record.state === 'active') && (record.id !== id))) {
				return { ...record, state: 'stopped', reason: 'The server stopped sending heartbeats.' }
			}
			return record
		}).sort((first, second) => first.startedAt - second.startedAt || first.id.localeCompare(second.id))
		const reference = ((own.state === 'active') && (own.port !== undefined))
			? { id, port: own.port, heartbeat: own.heartbeat }
			: null
		return { observedAt, managed: true, reference, servers }
	}

	function track(server: HttpServer)
	{
		server.on('connection', socket => {
			sockets.add(socket)
			socket.once('close', () => sockets.delete(socket))
		})
	}

	try {
		while (!stopping.signal.aborted) {
			if (!leader.listening) {
				const elected = await listenIfAvailable(leader, election)
				const previous = await readJSON<SavedReference>(reference)
				if (elected) {
					const address = standbyAddress ?? previous?.address ?? { host, port }
					const socketHost = (address.host === '::1') ? '::1' : '127.0.0.1'
					const demo = await startDemo(() => create({ runtime, separateWebSocket: true }),
						socketHost, previous?.websocketPort)
					dashboard = demo.server
					collaboration = demo.collaboration
					websocket = demo.websocket
					track(websocket)
					track(dashboard)
					if (!await listenIfAvailable(dashboard, address)) {
						await listen(dashboard, { host: address.host, port: 0 })
					}
					address.port = listeningPort(dashboard)
					const websocketPort = listeningPort(websocket)
					own = { id, startedAt, heartbeat: Date.now(), state: 'active', port: websocketPort }
					await writeJSON(path, own)
					await writeJSON(reference, { address, websocketPort })
					if (!process.env.SYNC_DEMO_STATE_DIR) {
						try {
							await writeJSON(join(dist, 'launcher.json'), { dashboardPort: address.port }, 0o644)
						}
						catch (error) {
							const code = ((error instanceof Error) && ('code' in error)) ? error.code : undefined
							if ((code !== 'EACCES') && (code !== 'EROFS')) {
									throw error
								}
							console.log('The local launcher address could not be published to the static demo.')
						}
					}
					console.log('Sync demo at ' + publicURL(address.host, address.port))
				}
				else {
					if (previous && (standbyAddress?.port !== previous.address.port)) {
						standbyAddress = previous.address
						const view = new URL('server-view.html', publicURL(standbyAddress.host, standbyAddress.port))
						view.searchParams.set('candidate', id)
						console.log('Standby server view at ' + view)
					}
					own.reason = 'Another demo server holds the lead. This WebSocket server is stopped while it waits.'
				}
			}
			own.heartbeat = Date.now()
			await writeJSON(path, own)
			await wait(heartbeatInterval, undefined, { signal: stopping.signal }).catch(error => {
				if (!(error instanceof Error) || (error.name !== 'AbortError')) {
					throw error
				}
			})
		}
	}
	finally {
		process.off('SIGINT', onInterrupt)
		process.off('SIGTERM', onTerminate)
		try {
			own = { ...own, heartbeat: Date.now(), state: 'stopped', reason }
			await writeJSON(path, own)
		}
		finally {
			collaboration?.close()
			for (const socket of sockets) {
				socket.destroy()
			}
			await Promise.all([close(dashboard), close(websocket)])
			await close(leader)
		}
	}
}
