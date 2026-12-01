import type { ServerMessage } from '../shared/protocol.js'
import type { Journal }       from './journal.js'

export function recover(session: string, journal: Journal, known: string[]): ServerMessage
{
	const advertised = new Set(known)

	return {
		type: 'history',
		session,
		transactions: journal.missingFrom(advertised),
		missing: Array.from(advertised).filter(id => !journal.get(id))
	}
}
