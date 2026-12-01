import { addressKey }         from './field-update.js'
import type { FieldAddress }  from './field-update.js'
import { parseAddress }       from './field-update.js'
import { readFieldAddress }   from './field-update.js'
import type { ClientMessage } from './protocol.js'
import type { ServerMessage } from './protocol.js'

export type WireField = FieldAddress | string

function mapField<T extends { field: unknown }, Field>(
	value: T | null | undefined, map: (field: T['field']) => Field | undefined
): (Omit<T, 'field'> & { field: Field }) | undefined
{
	if (!value) return
	const field = map(value.field)
	if (field !== undefined) {
		return { ...value, field }
	}
}

export function mapServerPresence<From, To>(
	message: ServerMessage<From>, map: (field: From) => To | undefined
): ServerMessage<To>
{
	switch (message.type) {
		case 'cursor':
			return { ...message, position: mapField(message.position, map) ?? null }
		case 'presence':
			return {
				...message,
				participants: message.participants.map(participant => ({
					...participant,
					field: (participant.field === null) ? null : (map(participant.field) ?? null),
					cursor: mapField(participant.cursor, map),
					range: mapField(participant.range, map)
				}))
			}
		case 'range':
			return { ...message, selection: mapField(message.selection, map) ?? null }
		default:
			return message
	}
}

export function readPresenceField(value: unknown): string | undefined
{
	if ((typeof value === 'string') && value) return value
	const address = readFieldAddress(value)
	if (address?.field) {
		return addressKey(address)
	}
}

export function wireClientPresence(message: ClientMessage): ClientMessage<WireField>
{
	switch (message.type) {
		case 'cursor':
			return { ...message, position: mapField(message.position, writePresenceField) ?? null }
		case 'focus':
			return { ...message, field: (message.field === null) ? null : writePresenceField(message.field) }
		case 'join':
			return { ...message, structuredPresence: true }
		case 'range':
			return { ...message, selection: mapField(message.selection, writePresenceField) ?? null }
		default:
			return message
	}
}

export function writePresenceField(field: string): WireField
{
	return parseAddress(field) ?? field
}
