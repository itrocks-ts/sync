
export type AckReceipt = string | [proof: string, user: User] | null

export type ClientMessage<Field = string> =
	| { type: 'ping', sent: number }
	| { type: 'join', session: string, known: string[], structuredPresence?: true }
	| { type: 'leave', session: string }
	| { type: 'push', session: string, transactions: Transaction[], detached?: boolean }
	| { type: 'focus', session: string, field: Field | null }
	| { type: 'cursor', session: string, position: CursorPosition<Field> | null }
	| { type: 'range', session: string, selection: RangeSelection<Field> | null }

export type ServerMessage<Field = string> =
	| { type: 'hello', client: string, user: User, personalFields?: true, structuredPresence?: true }
	| { type: 'pong', sent: number, time: number }
	| { type: 'history', session: string, transactions: Transaction[], missing: string[] }
	| { type: 'transactions', session: string, transactions: Transaction[], recovered?: boolean }
	| { type: 'ack', session: string, receipts: Record<string, AckReceipt>, transactions?: Transaction[] }
	| { type: 'presence', session: string, participants: Participant<Field>[] }
	| { type: 'cursor', session: string, client: string, position: CursorPosition<Field> | null }
	| { type: 'range', session: string, client: string, selection: RangeSelection<Field> | null }
	| { type: 'denied', session: string }

export interface Participant<Field = string>
{
	client : string
	user   : User
	field  : Field | null
	cursor?: CursorPosition<Field>
	range? : RangeSelection<Field>
}

export interface CursorPosition<Field = string>
{
	field : Field
	offset: number
}

export interface CursorRange
{
	start: number
	end:   number
}

export interface RangeSelection<Field = string>
{
	field : Field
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
export const PERSONAL     = '@personal:'

export function compareTransactions(a: Transaction, b: Transaction): number
{
	// A joining device's initial model values can only fill gaps in the shared draft.
	const fallback = Number(isFallback(b)) - Number(isFallback(a))
	if (fallback) return fallback
	return (a.timestamp - b.timestamp) || (a.id > b.id ? 1 : a.id < b.id ? -1 : 0)
}

function isFallback(transaction: Transaction): boolean
{
	return (transaction.type === 'field') && ((transaction.data as { fallback?: boolean } | null)?.fallback === true)
}
