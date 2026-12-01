import type { ServerMessage } from '../shared/protocol.js'

export interface Connection
{
	client:   string
	closed:   boolean
	sessions: Set<string>
	send(message: ServerMessage): void
}

export interface ServerSocket
{
	close(code: number, reason: string): void
	onClose(listener: () => void): void
	onMessage(listener: (data: string) => void): void
	send(message: string): void
}
