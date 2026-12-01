import type { CursorPosition } from '../../../shared/protocol.js'
import type { Plugin }         from '../../plugin.js'
import type { SelectionSource } from './local-selection.js'
import { textPresence }        from './text-presence.js'

export function cursor(): Plugin
{
	return rememberedCursor()
}

export function rememberedCursor(source?: SelectionSource): Plugin
{
	return textPresence<CursorPosition>('cursor', {
		local(field, { focused, offsets }) {
			return focused ? { field, offset: offsets.focus } : null
		},
		remote: participant => participant.cursor,
		send: (context, position) => context.cursor(position)
	}, source)
}
