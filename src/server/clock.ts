import type { ServerMessage } from '../shared/protocol.js'

export function pong(sent: number): ServerMessage
{
	return { type: 'pong', sent, time: Date.now() }
}
