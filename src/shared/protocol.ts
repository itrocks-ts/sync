
export type AckReceipt = string | [proof: string, user: User] | null

export type ClientMessage =
	| { type: 'ping', sent: number }
	| { type: 'join', session: string, known: string[] }
	| { type: 'leave', session: string }
	| { type: 'push', session: string, transactions: Transaction[], detached?: boolean }
	| { type: 'focus', session: string, field: string | null }
	| { type: 'cursor', session: string, position: CursorPosition | null }
	| { type: 'range', session: string, selection: RangeSelection | null }

export type ServerMessage =
	| { type: 'hello', client: string, user: User }
	| { type: 'pong', sent: number, time: number }
	| { type: 'history', session: string, transactions: Transaction[], missing: string[] }
	| { type: 'transactions', session: string, transactions: Transaction[], recovered?: boolean }
	| { type: 'ack', session: string, receipts: Record<string, AckReceipt>, transactions?: Transaction[] }
	| { type: 'presence', session: string, participants: Participant[] }
	| { type: 'cursor', session: string, client: string, position: CursorPosition | null }
	| { type: 'range', session: string, client: string, selection: RangeSelection | null }
	| { type: 'denied', session: string }

export interface Participant
{
	client : string
	user   : User
	field  : string | null
	cursor?: CursorPosition
	range? : RangeSelection
}

export interface CursorPosition
{
	field : string
	offset: number
}

export interface CursorRange
{
	start: number
	end:   number
}

export interface RangeSelection
{
	field : string
	ranges: readonly CursorRange[]
}

export function sameCursor(first: CursorPosition | null | undefined, second: CursorPosition | null | undefined): boolean
{
	return (first?.field === second?.field) && (first?.offset === second?.offset)
}

export function sameRange(first: RangeSelection | null | undefined, second: RangeSelection | null | undefined): boolean
{
	if (first?.field !== second?.field) return false
	const left  = first?.ranges
	const right = second?.ranges
	return (left === right) || (!!left && !!right && (left.length === right.length)
		&& left.every(({ start, end }, index) => (start === right[index].start) && (end === right[index].end)))
}

export interface Transaction
{
	id        : string
	client    : string
	timestamp : number
	type      : string
	data      : unknown
	user?     : User
	proof?    : string
}

export interface User
{
	id   : string
	name : string
}

export const DEFAULT_PATH = '/@itrocks/sync'

export function compareTransactions(a: Transaction, b: Transaction): number
{
	return (a.timestamp - b.timestamp) || (a.id > b.id ? 1 : a.id < b.id ? -1 : 0)
}
