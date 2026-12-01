import type { CursorPosition } from '../../../shared/protocol.js'
import type { Participant }    from '../../../shared/protocol.js'
import type { RangeSelection } from '../../../shared/protocol.js'
import type { User }           from '../../../shared/protocol.js'
import { addressKey }          from '../../field-address.js'
import { parseAddress }        from '../../field-address.js'
import type { Plugin }         from '../../plugin.js'
import type { PluginContext }  from '../../plugin.js'
import { CursorIndicators }    from './indicators.js'
import type { Target }         from './indicators.js'
import type { SelectionSource } from './local-selection.js'
import { trackTextSelection }  from './local-selection.js'
import { isCursorControl }     from './selection.js'

type Snapshot = NonNullable<ReturnType<SelectionSource['read']>>
type TextPresence = CursorPosition | RangeSelection

interface Options<T extends TextPresence>
{
	local(field: string, snapshot: Snapshot): T | null
	remote(participant: Participant): T | undefined
	send(context: PluginContext, value: T | null): void
}

const sources = new WeakMap<PluginContext['addresses'], SelectionSource>()

export function textPresence<T extends TextPresence>(
	name: 'cursor' | 'range', options: Options<T>, source?: SelectionSource
): Plugin
{
	return {
		name,
		init(context) {
			const { addresses, display, form } = context
			const abort     = new AbortController()
			const document  = form.ownerDocument
			const window    = document.defaultView!
			const selection = source ?? sources.get(addresses) ?? trackTextSelection(form, {
				multiple: name === 'range', signal: abort.signal
			})
			const peers     = new Map<string, { user: User, value?: T }>()
			const indicators = new CursorIndicators(document, name, targets)
			let frame = 0

			if (!source) {
				sources.set(addresses, selection)
			}

			function targets(): Target[]
			{
				const result: Target[] = []
				for (const [client, { user, value }] of peers) {
					if (!value || (('offset' in value) && (display?.caret === false))) continue
					const address = parseAddress(value.field)
					if (!address) continue
					const control = addresses.controls(address).find(isCursorControl)
					if (control) {
						result.push({ ...value, client, control, user })
					}
				}
				return result
			}

			function publish(snapshot: Snapshot | undefined): void
			{
				const control = snapshot?.control
				const address = control && !control.closest('[hidden]') && addresses.address(control)
				options.send(context, (address && snapshot) ? options.local(addressKey(address), snapshot) : null)
			}

			function schedule(): void
			{
				if (context.muted()) return
				const snapshot = selection.read()
				if (source || !snapshot?.focused) {
					window.cancelAnimationFrame(frame)
					frame = 0
					publish(snapshot)
					return
				}
				if (frame) return
				frame = window.requestAnimationFrame(() => {
					frame = 0
					publish(selection.read())
				})
			}

			selection.subscribe(schedule, abort.signal)
			schedule()

			return {
				[name](client: string, value: T | null) {
					const peer = peers.get(client)
					if (!peer) return
					peer.value = value ?? undefined
					indicators.schedule()
				},
				destroy() {
					abort.abort()
					window.cancelAnimationFrame(frame)
					indicators.destroy()
					options.send(context, null)
				},
				flush() {
					if (peers.size) {
						indicators.schedule()
					}
					schedule()
				},
				presence(participants, self) {
					peers.clear()
					for (const participant of participants) {
						if (participant.client === self) continue
						peers.set(participant.client, { user: participant.user, value: options.remote(participant) })
					}
					indicators.schedule()
				}
			}
		}
	}
}
