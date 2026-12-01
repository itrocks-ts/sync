import type { Participant } from '../../../shared/protocol.js'
import type { User } from '../../../shared/protocol.js'
import { addressKey } from '../../field-address.js'
import { parseAddress } from '../../field-address.js'
import { targetControl } from '../../field-address.js'
import { fieldSurface }  from '../../field-surface.js'
import type { Plugin } from '../../plugin.js'
import { Indicators } from './indicators.js'

export interface FocusOptions
{
	badge?  : boolean
	border? : boolean
	caret?  : boolean
	onPresence?(participants: readonly Participant[], form: HTMLFormElement): void
}

export function focus({ badge = true, border = true, caret, onPresence }: FocusOptions = {}): Plugin
{
	return {
		name: 'focus',
		init(context) {
			const { addresses, collections, display, form } = context
			const abort      = new AbortController()
			const document   = form.ownerDocument
			const indicators = (badge || border) ? new Indicators(document, badge, border) : undefined
			let participants : readonly Participant[] = []
			let self         : string | undefined
			let windowBlurred = false

			if (display && (caret !== undefined)) {
				display.caret = caret
			}

			function report(target: EventTarget | null = document.activeElement): void
			{
				if (windowBlurred || !document.hasFocus()) {
					context.focus(null)
					return
				}
				const control = targetControl(target)
				const address = control && addresses.address(control)
				context.focus(address ? addressKey(address) : null)
			}

			function render(): void
			{
				if (!indicators) return
				const fields = new Map<HTMLElement, User[]>()
				for (const participant of participants) {
					if ((participant.client === self) || !participant.field) continue
					const address = parseAddress(participant.field)
					if (!address) continue
					for (const control of addresses.controls(address)) {
						if (control.checkVisibility?.({ visibilityProperty: true }) === false) continue
						const target = fieldSurface(control, form, collections.locate(control)?.element)
						const users  = fields.get(target) ?? []
						if (!users.some(user => user.id === participant.user.id)) {
							users.push(participant.user)
						}
						fields.set(target, users)
					}
				}
				for (const users of fields.values()) {
					users.sort((a, b) => (a.id < b.id) ? -1 : Number(a.id > b.id))
				}
				indicators.render(fields)
			}

			document.addEventListener('focusin', event => {
				if (!context.muted()) {
					report(event.target)
				}
			}, { signal: abort.signal })
			document.addEventListener('focusout', event => {
				if (!context.muted()) {
					report(event.relatedTarget)
				}
			}, { signal: abort.signal })
			document.defaultView?.addEventListener('blur', () => {
				windowBlurred = true
				report(null)
			}, { signal: abort.signal })
			document.defaultView?.addEventListener('focus', () => {
				windowBlurred = false
				report()
			}, { signal: abort.signal })
			report()

			return {
				destroy() {
					abort.abort()
					context.focus(null)
					indicators?.destroy()
				},
				flush() {
					report()
					render()
				},
				presence(values, connection) {
					self         = connection
					participants = values
					onPresence?.(values, form)
					render()
				}
			}
		}
	}
}
