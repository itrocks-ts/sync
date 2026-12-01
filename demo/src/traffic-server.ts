import type { IncomingMessage } from 'node:http'
import type { ServerResponse }  from 'node:http'
import type { Socket }          from 'node:net'
import type { WebSocket }       from 'ws'

import { userColour }               from '../../dist/client/user-colour.js'
import type { WebSocketSyncOptions } from '../../dist/server/websocket.js'
import { demoPerson }             from './people.js'
import { people }                 from './people.js'
import { maxTrafficLogBytes }      from './traffic.js'
import type { NetworkOutages }   from './traffic.js'
import type { TrafficClient }     from './traffic.js'
import { trafficColour }         from './traffic.js'
import { trafficIcons }           from './traffic.js'
import type { TrafficLogMessage } from './traffic.js'
import type { TrafficLogTime }    from './traffic.js'
import type { TrafficMessage }    from './traffic.js'
import type { TrafficStatistics } from './traffic.js'
import type { TrafficTopology }   from './traffic.js'

type TrafficData = TrafficLogMessage | TrafficMessage | TrafficStatistics | TrafficTopology

interface ConnectedClient extends TrafficClient
{
	dashboard: string | null
	number: number
}

interface DashboardOutages extends Pick<NetworkOutages, 'clients' | 'server'>
{
	dashboard: string
}

interface LogExchange
{
	colour: string
	times: ReadonlyMap<string, number>
}

interface Room
{
	clients: Map<Socket, ConnectedClient>
	forwarded: Set<string>
	lastLetter?: string
	letters: Map<number, LogExchange>
	log?: OutgoingLog[]
	network: Map<WebSocket, DashboardOutages>
	paused: Map<number, PausedClient>
	statistics: TrafficStatistics
	statisticsPending?: boolean
	topology: TrafficTopology
	viewers: Set<ServerResponse>
}

interface ObservedMessage
{
	receipts?: unknown
	transactions?: unknown
	type?: unknown
}

interface OutgoingLog
{
	clients: ConnectedClient[]
	kind: TrafficLogMessage['kind']
	letter?: string
	origin?: number
	originClient?: number
	payload: string
	targets: Map<number, string>
	time: number
	transactionTime?: TrafficLogTime
}

interface PausedClient
{
	client: ConnectedClient
	expiry?: ReturnType<typeof setTimeout>
}

interface Registration
{
	client: ConnectedClient
	id: string
	room: Room
}

const clientLimit     = 6
const emptyStatistics = { bytes: 0, forwarded: 0, stored: 0, transmissions: 0 }
const heartbeat       = 15_000
const letterColours   = ['#ffc400', '#ff466d', '#ff8a30', '#f35cff', '#4ae4ff', '#ffd9f3', '#b89bff']
const numbers         = new Map(Object.keys(people).map((person, index) => [person, index + 1]))
const reconnectWindow = 8000

function colourDistance(first: number, second: number): number
{
	// Weight RGB differences by their approximate visual impact.
	const red       = (first >> 16) - (second >> 16)
	const green     = ((first >> 8) & 255) - ((second >> 8) & 255)
	const blue      = (first & 255) - (second & 255)
	const redWeight = 2 + ((first >> 16) + (second >> 16)) / 512
	return redWeight * red ** 2 + 4 * green ** 2 + (5 - redWeight) * blue ** 2
}

function networkState(room: Room, dashboard: string | null, number?: number)
{
	const requests = [...room.network.values()]
	return {
		offlineClient: (number !== undefined)
			&& requests.some(state => (state.dashboard === dashboard) && state.clients.includes(number)),
		offlineServer: requests.some(state => state.server)
	}
}

function validNumbers(value: unknown): value is number[]
{
	return Array.isArray(value)
		&& value.every(number => Number.isInteger(number) && (number >= 1) && (number <= numbers.size))
}

function messageKind(message?: ObservedMessage): TrafficMessage['kind']
{
	const kind = message?.type
	if ((typeof kind === 'string') && Object.hasOwn(trafficIcons, kind)) {
		return kind as keyof typeof trafficIcons
	}
}

function readMessage(message?: string): ObservedMessage | undefined
{
	if (message === undefined) return

	try {
		return JSON.parse(message)
	}
	catch {
		// The monitor still represents traffic it cannot classify.
	}
}

function publish(viewers: Iterable<ServerResponse>, event: string, value: TrafficData)
{
	let data = JSON.stringify(value)
	if ('payload' in value) {
		const size = Buffer.byteLength(data)
		if (size > maxTrafficLogBytes) {
			data = JSON.stringify({ ...value, payload: 'Message exceeds the 1 MB log limit (' + size + ' bytes).' })
		}
	}
	const message = 'event: ' + event + '\ndata: ' + data + '\n\n'
	for (const response of viewers) {
		// A single large frame can exceed the high-water mark on a healthy connection.
		if (response.writableLength > 1_000_000) {
			response.destroy()
		}
		else {
			response.write(message)
		}
	}
}

function readTransactionTimes(message?: ObservedMessage, exchange?: LogExchange): Map<string, number>
{
	const times = new Map<string, number>()
	if (Array.isArray(message?.transactions)) {
		for (const transaction of message.transactions) {
			const id   = transaction?.id
			const time = transaction?.timestamp
			if ((typeof id === 'string') && !times.has(id) && (typeof time === 'number') && (Math.abs(time) <= 8.64e15)) {
				times.set(id, time)
			}
		}
	}

	const receipts = message?.receipts
	if (exchange && (message?.type === 'ack') && receipts && (typeof receipts === 'object')) {
		for (const id of Object.keys(receipts)) {
			const time = exchange.times.get(id)
			if ((time !== undefined) && !times.has(id)) {
				times.set(id, time)
			}
		}
	}
	return times
}

function transactionTime(times: ReadonlyMap<string, number>): TrafficLogTime | undefined
{
	if (!times.size) return

	let first = Infinity
	let last  = -Infinity
	for (const time of times.values()) {
		first = Math.min(first, time)
		last  = Math.max(last, time)
	}
	return { first, last }
}

export class DemoTraffic
{

	private nextClient = 0
	private readonly registered = new WeakMap<Socket, Registration>()
	private readonly rooms      = new Map<string, Room>()

	observe: NonNullable<WebSocketSyncOptions['onTraffic']> = (request, event, origin, message, bytes = 0) => {
		const socket = request.socket
		if (event === 'connect') {
			this.register(request)
			return
		}

		const entry = this.registered.get(socket)
		if (!entry) return

		const { client, room } = entry
		if (event === 'disconnect') {
			this.registered.delete(socket)
			room.clients.delete(socket)
			this.resetEmptyRoom(room)
			this.update(room)
			this.removeIfEmpty(entry.id, room)
		}
		else {
			const time    = room.viewers.size ? Date.now() : undefined
			const visible = room.viewers.size && room.topology.clients.some(({ id }) => id === client.id)
			const parsed  = (room.viewers.size || (event === 'outgoing')) ? readMessage(message) : undefined
			const kind    = messageKind(parsed)

			room.statistics.transmissions ++
			room.statistics.bytes += bytes
			if ((event === 'outgoing') && (kind === 'transactions') && Array.isArray(parsed?.transactions)) {
				for (const transaction of parsed.transactions) {
					if (typeof transaction?.id === 'string') {
						room.forwarded.add(transaction.id)
					}
				}
				room.statistics.forwarded = room.forwarded.size
			}
			this.publishStatistics(room)
			if (time === undefined) return

			const source = origin && this.registered.get(origin.request.socket)
			if (visible) {
				const author = ((kind === 'push') || (kind === 'transactions')) && (source?.room === room)
					? source.client
					: undefined
				publish(room.viewers, 'message', {
					author: author?.number,
					client: client.id,
					colour: author?.colour,
					direction: event,
					incoming: origin?.id,
					kind
				})
			}
			if (event === 'incoming') {
				this.flushLog(room)
				const letter = this.chooseLetter(room, kind ?? 'unknown')
				const times  = readTransactionTimes(parsed)
				if (origin) {
					room.letters.set(origin.id, { colour: letter, times })
					void origin.done.then(() => room.letters.delete(origin.id))
				}
				this.publishLog(room, {
					kind: kind ?? 'unknown',
					letter,
					payload: message ?? ('Binary frame (' + bytes + ' bytes)'),
					source: client.name,
					targets: ['Server'],
					time,
					transactionTime: transactionTime(times)
				})
			}
			else if (message !== undefined) {
				this.logOutgoing(room, client, message, parsed, time, origin?.id, source?.client.id)
			}
		}
	}

	acceptUpgrade(url: URL)
	{
		const room = this.rooms.get(url.searchParams.get('room') ?? '')
		if (!room?.network.size) return true

		const number = numbers.get(url.searchParams.get('person') ?? 'alex')
		const state  = networkState(room, url.searchParams.get('dashboard'), number)
		return !state.offlineServer && !state.offlineClient
	}

	controlNetwork(id: string, dashboard: string, socket: WebSocket)
	{
		let room: Room | undefined
		let alive = true
		const timer = setInterval(() => {
			if (!alive) {
				socket.terminate()
				return
			}
			alive = false
			socket.ping()
		}, heartbeat).unref()
		socket.on('pong', () => { alive = true })
		socket.on('error', () => socket.terminate())
		socket.on('message', (data, binary) => {
			if (binary) return

			let state: Partial<NetworkOutages> | null
			try {
				state = JSON.parse(data.toString())
			}
			catch {
				return
			}
			if (
				!state || (typeof state.server !== 'boolean') || !validNumbers(state.clients) || !validNumbers(state.panels)
			) return

			room ??= this.room(id)
			room.network.set(socket, { clients: state.clients, dashboard, server: state.server })
			for (const [clientId, paused] of room.paused) {
				if ((paused.client.dashboard !== dashboard) || state.panels.includes(paused.client.number)) continue
				clearTimeout(paused.expiry)
				room.paused.delete(clientId)
			}
			this.applyNetwork(id, room)
			this.removeIfEmpty(id, room)
		})
		socket.once('close', () => {
			clearInterval(timer)
			if (!room) return

			room.network.delete(socket)
			this.applyNetwork(id, room)
			this.removeIfEmpty(id, room)
		})
	}

	resetCounters(id: string)
	{
		const room = this.rooms.get(id)
		if (!room) return

		this.clearCounters(room)
		this.publishStatistics(room)
	}

	updateJournal(session: string, stored: number)
	{
		const id = /^demo:([a-f0-9]{32})$/.exec(session)?.[1]
		if (!id) return

		const room = this.rooms.get(id)
		if (!room) return

		room.statistics.stored = stored
		this.publishStatistics(room)
		this.removeIfEmpty(id, room)
	}

	watch(id: string, request: IncomingMessage, response: ServerResponse)
	{
		response.writeHead(200, {
			'Cache-Control': 'no-store',
			'Content-Type': 'text/event-stream; charset=utf-8',
			'X-Accel-Buffering': 'no'
		})
		if (request.method === 'HEAD') {
			response.end()
			return
		}

		const room = this.room(id)
		room.viewers.add(response)
		const timer = setInterval(() => {
			if (!response.write(': keep-alive\n\n')) {
				response.destroy()
			}
		}, heartbeat).unref()
		response.once('close', () => {
			clearInterval(timer)
			room.viewers.delete(response)
			this.removeIfEmpty(id, room)
		})
		publish([response], 'topology', room.topology)
		publish([response], 'statistics', (room.clients.size || room.paused.size) ? room.statistics : emptyStatistics)
	}

	private applyNetwork(id: string, room: Room)
	{
		for (const [socket, client] of room.clients) {
			if (socket.destroyed) continue
			const state = networkState(room, client.dashboard, client.number)
			if (!state.offlineClient && !state.offlineServer) continue

			room.paused.set(client.id, { client: { ...client, ...state } })
			socket.destroy()
		}
		for (const [clientId, paused] of room.paused) {
			const state = networkState(room, paused.client.dashboard, paused.client.number)
			if (state.offlineClient || state.offlineServer) {
				clearTimeout(paused.expiry)
				paused.expiry = undefined
				Object.assign(paused.client, state)
			}
			else {
				// Keep the marked link in place while the client makes its normal retry.
				paused.expiry ??= setTimeout(() => {
					room.paused.delete(clientId)
					this.resetEmptyRoom(room)
					this.update(room)
					this.removeIfEmpty(id, room)
				}, reconnectWindow).unref()
			}
		}
		this.resetEmptyRoom(room)
		this.update(room)
	}

	private chooseLetter(room: Room, kind: TrafficLogMessage['kind'])
	{
		const preferred = trafficColour(kind)
		const used      = new Set([...room.letters.values()].map(({ colour }) => colour))
		if (room.lastLetter) {
			used.add(room.lastLetter)
		}
		if (!used.has(preferred)) return preferred

		const references = [...used].filter(colour => colour.startsWith('#')).map(colour => parseInt(colour.slice(1), 16))
		let   alternative: string | undefined
		let   best       = 0
		for (const colour of letterColours) {
			if (used.has(colour)) continue
			const rgb      = parseInt(colour.slice(1), 16)
			const distance = Math.min(...references.map(reference => colourDistance(rgb, reference)))
			if (distance > best) {
				alternative = colour
				best        = distance
			}
		}
		if (alternative) return alternative

		for (let index = 0; ; index ++) {
			const hue = (index * 137.507764) % 360
			if ((hue > 65) && (hue < 185)) continue
			const colour = 'hsl(' + hue + ' 80% 65%)'
			if (!used.has(colour)) return colour
		}
	}

	private clearCounters(room: Room)
	{
		room.forwarded.clear()
		room.statistics = { ...emptyStatistics, stored: room.statistics.stored }
	}

	private flushLog(room: Room)
	{
		const pending = room.log
		if (!pending) return

		room.log = undefined
		for (const log of pending) {
			const missing   = log.clients.filter(client => !log.targets.has(client.id))
			const forwarded = (log.kind === 'cursor') || (log.kind === 'range') || (log.kind === 'transactions')
			const excluded  = (missing.length === 1)
				&& ((log.targets.size > 1) || (forwarded && (missing[0].id === log.originClient)))
				? missing[0].name
				: undefined
			this.publishLog(room, {
				excluded,
				kind: log.kind,
				letter: log.letter,
				payload: log.payload,
				source: 'Server',
				targets: [...log.targets.values()],
				time: log.time,
				transactionTime: log.transactionTime
			})
		}
	}

	private logOutgoing(
		room: Room, client: ConnectedClient, payload: string, parsed: ObservedMessage | undefined,
		time: number, origin?: number, originClient?: number
	)
	{
		const pending = room.log
		const current = pending?.findLast(log => (log.payload === payload) && (log.origin === origin))
		if (current && !current.targets.has(client.id)) {
			current.targets.set(client.id, client.name)
			return
		}

		const exchange          = (origin === undefined) ? undefined : room.letters.get(origin)
		const log: OutgoingLog = {
			clients: [...room.clients].filter(([socket]) => !socket.destroyed).map(([, client]) => client),
			kind: messageKind(parsed) ?? 'unknown',
			letter: exchange?.colour,
			origin,
			originClient,
			payload,
			targets: new Map([[client.id, client.name]]),
			time,
			transactionTime: transactionTime(readTransactionTimes(parsed, exchange))
		}
		if (pending) {
			pending.push(log)
			return
		}

		const batch = [log]
		room.log = batch
		// A broadcast is synchronous, including wire variants for peers with different capabilities.
		queueMicrotask(() => {
			if (room.log === batch) {
				this.flushLog(room)
			}
		})
	}

	private publishLog(room: Room, message: TrafficLogMessage)
	{
		const letter = message.letter ?? this.chooseLetter(room, message.kind)
		room.lastLetter = letter
		publish(room.viewers, 'log', { ...message, letter })
	}

	private publishStatistics(room: Room)
	{
		if (!room.viewers.size || room.statisticsPending) return

		room.statisticsPending = true
		queueMicrotask(() => {
			room.statisticsPending = false
			publish(room.viewers, 'statistics', (room.clients.size || room.paused.size) ? room.statistics : emptyStatistics)
		})
	}

	private register(request: IncomingMessage)
	{
		const socket = request.socket
		const params = new URL(request.url ?? '/', 'http://localhost').searchParams
		const id     = params.get('room')
		const person = params.get('person') ?? 'alex'
		const name   = demoPerson(person)
		const number = numbers.get(person)
		if (!id || !/^[a-f0-9]{32}$/.test(id) || !name || !number) return

		const dashboard = params.get('dashboard')
		const room      = this.room(id)
		const paused    = [...room.paused.values()].find(({ client }) =>
			(client.dashboard === dashboard) && (client.number === number))
		const client = {
			colour: userColour({ id: person, name }), dashboard, id: paused?.client.id ?? ++ this.nextClient, name, number
		}
		if (paused) {
			clearTimeout(paused.expiry)
			room.paused.delete(client.id)
		}
		this.registered.set(socket, { client, id, room })
		room.clients.set(socket, client)
		this.update(room)
	}

	private removeIfEmpty(id: string, room: Room)
	{
		if (room.clients.size || room.network.size || room.paused.size || room.viewers.size || room.statistics.stored) return

		this.rooms.delete(id)
	}

	private resetEmptyRoom(room: Room)
	{
		if (room.clients.size || room.paused.size) return

		this.clearCounters(room)
	}

	private room(id: string)
	{
		let room = this.rooms.get(id)
		if (!room) {
			room = {
				clients: new Map(),
				forwarded: new Set(),
				letters: new Map(),
				network: new Map(),
				paused: new Map(),
				statistics: { ...emptyStatistics },
				topology: { clients: [], count: 0 },
				viewers: new Set()
			}
			this.rooms.set(id, room)
		}
		return room
	}

	private update(room: Room)
	{
		const routes = new Map([...room.clients.values()].map(client => [client.id, client]))
		for (const [id, { client }] of room.paused) {
			routes.set(id, client)
		}
		const clients = [...routes.values()]
			.sort((first, second) => (first.number - second.number) || (first.id - second.id))
			.slice(0, clientLimit)
			.map(({ colour, id, name, offlineClient, offlineServer }) => ({ colour, id, name, offlineClient, offlineServer }))
		room.topology = { clients, count: routes.size }
		publish(room.viewers, 'topology', room.topology)
		this.publishStatistics(room)
	}

}
