import type { User }   from '../../../shared/protocol.js'
import type { Plugin } from '../../plugin.js'
import { userBadge }   from '../../user-badge.js'

export interface PresenceOptions
{
	selector: string
}

export function presence({ selector }: PresenceOptions): Plugin
{
	return {
		name: 'presence',
		init({ form, mute, user }) {
			let badges : HTMLElement[] = []
			let key    = '[]'
			let shown  = key
			let target = form.querySelector(selector)
			let users  : User[] = []

			function clear(): void
			{
				for (const badge of badges) {
					badge.remove()
				}
				badges = []
			}

			function render(): void
			{
				mute(() => {
					// Keep the target when adding badges changes whether it matches the selector.
					const next = (target && form.contains(target)) ? target : form.querySelector(selector)
					if ((next === target) && (shown === key) && badges.every(badge => badge.parentElement === next)) return

					clear()
					shown  = key
					target = next
					if (!target) return

					badges = users.map(user => {
						const badge = userBadge(form.ownerDocument, user, 'itrocks-sync-presence-badge')
						badge.style.display = 'inline-block'
						return badge
					})
					target.append(...badges)
				})
			}

			return {
				destroy: clear,
				flush: render,
				presence(participants, self) {
					const unique = new Map<string, User>()
					const ownId  = user()?.id ?? participants.find(participant => participant.client === self)?.user.id
					for (const participant of participants) {
						if ((participant.client === self) || (participant.user.id === ownId)) continue
						unique.set(participant.user.id, participant.user)
					}
					users = [...unique.values()].sort((first, second) =>
						(first.id < second.id) ? -1 : Number(first.id > second.id))
					key = JSON.stringify(users.map(({ id, name }) => [id, name]))
					render()
				}
			}
		}
	}
}
