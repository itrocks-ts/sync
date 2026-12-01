import type { IncomingMessage } from 'node:http'
import type { ServerResponse }  from 'node:http'
import type { Socket }          from 'node:net'

import { userColour }               from '../../dist/client/user-colour.js'
import type { WebSocketSyncOptions } from '../../dist/server/websocket.js'
import { demoPerson }             from './people.js'
import { people }                 from './people.js'
import type { TrafficClient }     from './traffic.js'
import { trafficIcons }           from './traffic.js'
import type { TrafficMessage }    from './traffic.js'
import type { TrafficStatistics } from './traffic.js'
import type { TrafficTopology }   from './traffic.js'

type TrafficData = TrafficMessage | TrafficStatistics | TrafficTopology

interface ConnectedClient extends TrafficClient
{
	number: number
}

interface Room
{
	clients: Map<Socket, ConnectedClient>
	forwarded: Set<string>
	statistics: TrafficStatistics
	statisticsPending?: boolean
	topology: TrafficTopology
	viewers: Set<ServerResponse>
}

interface ObservedMessage
{
	transactions?: unknown
	type?: unknown
}

interface Registration
{
	client: TrafficClient
	id: string
	room: Room
}

const clientLimit     = 6
const emptyStatistics = { bytes: 0, forwarded: 0, stored: 0, transmissions: 0 }
const heartbeat       = 15_000
const numbers         = new Map(Object.keys(people).map((person, index) => [person, index + 1]))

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
	const message = 'event: ' + event + '\ndata: ' + JSON.stringify(value) + '\n\n'
	for (const response of viewers) {
		if (!response.write(message)) {
			response.destroy()
		}
	}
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
			const visible = room.viewers.size && room.topology.clients.some(({ id }) => id === client.id)
			const parsed  = (visible || (event === 'outgoing')) ? readMessage(message) : undefined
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
			if (visible) {
				const source = origin && this.registered.get(origin.request.socket)
				const colour = ((kind === 'push') || (kind === 'transactions')) && (source?.room === room)
					? source.client.colour
					: undefined
				publish(room.viewers, 'message', { client: client.id, colour, direction: event, incoming: origin?.id, kind })
			}
		}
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
		publish([response], 'statistics', room.clients.size ? room.statistics : emptyStatistics)
	}

	private clearCounters(room: Room)
	{
		room.forwarded.clear()
		room.statistics = { ...emptyStatistics, stored: room.statistics.stored }
	}

	private publishStatistics(room: Room)
	{
		if (!room.viewers.size || room.statisticsPending) return

		room.statisticsPending = true
		queueMicrotask(() => {
			room.statisticsPending = false
			publish(room.viewers, 'statistics', room.clients.size ? room.statistics : emptyStatistics)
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

		const room   = this.room(id)
		const client = { colour: userColour({ id: person, name }), id: ++ this.nextClient, name, number }
		this.registered.set(socket, { client, id, room })
		room.clients.set(socket, client)
		this.update(room)
	}

	private removeIfEmpty(id: string, room: Room)
	{
		if (room.clients.size || room.viewers.size || room.statistics.stored) return

		this.rooms.delete(id)
	}

	private resetEmptyRoom(room: Room)
	{
		if (room.clients.size) return

		this.clearCounters(room)
	}

	private room(id: string)
	{
		let room = this.rooms.get(id)
		if (!room) {
			room = {
				clients: new Map(),
				forwarded: new Set(),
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
		const clients = [...room.clients.values()]
			.sort((first, second) => (first.number - second.number) || (first.id - second.id))
			.slice(0, clientLimit)
			.map(({ colour, id, name }) => ({ colour, id, name }))
		room.topology = { clients, count: room.clients.size }
		publish(room.viewers, 'topology', room.topology)
		this.publishStatistics(room)
	}

}
