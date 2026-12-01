import type { Participant }   from '../shared/protocol.js'
import type { ServerMessage } from '../shared/protocol.js'
import type { Connection }    from './connection.js'

export type Participants = Map<string, Membership>

export interface Membership
{
	presence: Participant
	send:     Connection['send']
}

export function presence(session: string, participants: Participants): ServerMessage
{
	return {
		type: 'presence',
		session,
		participants: Array.from(participants.values(), member => member.presence)
	}
}
