import type { ClientMessage } from '../../dist/shared/protocol.js'
import type { ServerMessage } from '../../dist/shared/protocol.js'

export interface TrafficClient
{
	colour: string
	id: number
	name: string
}

export interface TrafficMessage
{
	client: number
	colour?: string
	direction: 'incoming' | 'outgoing'
	incoming?: number
	kind?: keyof typeof trafficIcons
}

export interface TrafficStatistics
{
	bytes: number
	forwarded: number
	stored: number
	transmissions: number
}

export interface TrafficTopology
{
	clients: TrafficClient[]
	count: number
}

export const trafficIcons = {
	ack:          'ack',
	cursor:       'text',
	denied:       'denied',
	focus:        'text',
	hello:        'hello',
	history:      'history',
	join:         'join',
	leave:        'leave',
	ping:         'heartbeat',
	pong:         'heartbeat',
	presence:     'presence',
	push:         'transaction',
	range:        'text',
	transactions: 'transaction'
} as const satisfies Record<ClientMessage['type'] | ServerMessage['type'], string>
