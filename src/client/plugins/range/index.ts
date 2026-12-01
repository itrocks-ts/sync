import type { RangeSelection } from '../../../shared/protocol.js'
import type { Plugin }         from '../../plugin.js'
import type { SelectionSource } from '../cursor/local-selection.js'
import { rangesOf }            from '../cursor/selection.js'
import { textPresence }        from '../cursor/text-presence.js'

export function range(): Plugin
{
	return rememberedRange()
}

export function rememberedRange(source?: SelectionSource): Plugin
{
	return textPresence<RangeSelection>('range', {
		local(field, { offsets }) {
			const ranges = rangesOf(offsets)
			return ranges.length ? { field, ranges } : null
		},
		remote: participant => participant.range,
		send: (context, selection) => context.range(selection)
	}, source)
}
