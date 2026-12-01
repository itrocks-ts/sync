import { readPresenceField }    from '../shared/presence-wire.js'
import type { ClientMessage } from '../shared/protocol.js'
import type { CursorPosition } from '../shared/protocol.js'
import type { CursorRange }    from '../shared/protocol.js'
import type { RangeSelection } from '../shared/protocol.js'
import type { Transaction }   from '../shared/protocol.js'
import type { User }          from '../shared/protocol.js'

function isObject(value: unknown): value is Record<string, unknown>
{
	return (typeof value === 'object') && (value !== null)
}

function isString(value: unknown): value is string
{
	return (typeof value === 'string') && (value.length > 0)
}

export function readClientMessage(data: string): ClientMessage | undefined
{
	let message: unknown

	try {
		message = JSON.parse(data)
	}
	catch {
		return
	}

	if (!isObject(message)) return

	if (message.type === 'ping') {
		if ((typeof message.sent === 'number') && Number.isFinite(message.sent)) {
			return { type: 'ping', sent: message.sent }
		}
		return
	}

	const { session } = message

	if (!isString(session)) return

	switch (message.type) {
		case 'cursor': {
			const position = (message.position === null) ? null : readCursor(message.position)
			if (position !== undefined) {
				return { type: 'cursor', session, position }
			}
			break
		}
		case 'focus': {
			const field = (message.field === null) ? null : readPresenceField(message.field)
			if (field !== undefined) {
				return { type: 'focus', session, field }
			}
			break
		}
		case 'join':
			if (Array.isArray(message.known) && message.known.every(isString)) {
				const structuredPresence = (message.structuredPresence === true) ? true : undefined
				return { type: 'join', session, known: message.known, structuredPresence }
			}
			break
		case 'leave':
			return { type: 'leave', session }
		case 'push':
			if (Array.isArray(message.transactions)) {
				const transactions = message.transactions.map(readTransaction)
					.filter((transaction): transaction is Transaction => transaction !== undefined)

				return { type: 'push', session, transactions, detached: message.detached === true }
			}
			break
		case 'range': {
			const selection = (message.selection === null) ? null : readRange(message.selection)
			if (selection !== undefined) {
				return { type: 'range', session, selection }
			}
			break
		}
	}
}

function readCursor(value: unknown): CursorPosition | undefined
{
	if (!isObject(value)) return
	const field  = readPresenceField(value.field)
	const offset = value.offset
	if (field && isOffset(offset)) return { field, offset }
}

function readRange(value: unknown): RangeSelection | undefined
{
	if (!isObject(value)) return
	const field  = readPresenceField(value.field)
	const ranges = value.ranges
	if (!field || !Array.isArray(ranges) || !ranges.length) return
	const validated: CursorRange[] = []
	for (const range of ranges) {
		if (!isObject(range)) return
		const { start, end } = range
		if (!isOffset(start) || !isOffset(end) || (start >= end)) return
		validated.push({ start, end })
	}
	return { field, ranges: validated }
}

function isOffset(value: unknown): value is number
{
	return (typeof value === 'number') && Number.isSafeInteger(value) && (value >= 0)
}

function readTransaction(value: unknown): Transaction | undefined
{
	if (!isObject(value)) return

	const { client, data, id, proof, timestamp, type, user } = value

	if (
		!isString(id) || !isString(client) || !isString(type) || !('data' in value)
		|| (typeof timestamp !== 'number') || !Number.isFinite(timestamp)
	) {
		return
	}

	const transaction: Transaction = { client, data, id, timestamp, type }

	if (isString(proof) && (proof.length === 64) && isUser(user)) {
		transaction.proof = proof
		transaction.user  = { id: user.id, name: user.name }
	}
	return transaction
}

export function isUser(value: unknown): value is User
{
	return isObject(value) && isString(value.id) && isString(value.name)
}
