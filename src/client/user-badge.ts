import type { User }  from '../shared/protocol.js'
import { initials }   from './user-colour.js'
import { userColour } from './user-colour.js'

export function userBadge(document: Document, user: User, className: string): HTMLElement
{
	const badge = document.createElement('span')
	badge.className   = className
	badge.textContent = initials(user)
	badge.title       = user.name
	badge.setAttribute('aria-label', user.name)
	badge.setAttribute('role', 'img')
	Object.assign(badge.style, {
		background    : userColour(user),
		borderRadius  : '3px',
		color         : 'white',
		font          : '600 11px/18px system-ui, sans-serif',
		minWidth      : '22px',
		padding       : '0 3px',
		pointerEvents : 'auto',
		textAlign     : 'center'
	})
	return badge
}
