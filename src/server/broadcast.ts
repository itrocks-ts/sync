import type { ServerMessage } from '../shared/protocol.js'
import type { Participants }  from './participants.js'

export function broadcast(participants: Participants, message: ServerMessage, except?: string)
{
	for (const [client, participant] of participants) {
		if (client === except) continue
		participant.send(message)
	}
}
