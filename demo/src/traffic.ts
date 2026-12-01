import type { ClientMessage } from '../../dist/shared/protocol.js'
import type { ServerMessage } from '../../dist/shared/protocol.js'

export type TrafficKind = ClientMessage['type'] | ServerMessage['type']

export interface NetworkOutages
{
	clients: readonly number[]
	panels: readonly number[]
	server: boolean
}

export interface TrafficClient
{
	colour: string
	id: number
	name: string
	offlineClient?: boolean
	offlineServer?: boolean
}

export interface TrafficMessage
{
	author?: number
	client: number
	colour?: string
	direction: 'incoming' | 'outgoing'
	incoming?: number
	kind?: TrafficKind
}

export interface TrafficLogMessage
{
	excluded?: string
	kind: TrafficKind | 'unknown'
	letter?: string
	payload: string
	source: string
	targets: string[]
	time?: number
	transactionTime?: TrafficLogTime
}

export interface TrafficLogTime
{
	first: number
	last: number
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

export const maxTrafficLogBytes = 1_000_000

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
} as const satisfies Record<TrafficKind, string>

export const trafficColours = {
	ack:         '#00a33c',
	denied:      '#e83d50',
	heartbeat:   '#dc3f81',
	hello:       '#be8107',
	history:     '#785cde',
	join:        '#009e87',
	leave:       '#d26924',
	presence:    '#ae52c9',
	text:        '#0095d0',
	transaction: '#008cff',
	unknown:     '#778296'
} as const satisfies Record<(typeof trafficIcons)[TrafficKind] | 'unknown', string>

export function trafficColour(kind: TrafficLogMessage['kind']): string
{
	return trafficColours[(kind === 'unknown') ? kind : trafficIcons[kind]]
}
