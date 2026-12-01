import type { User } from '../../../shared/protocol.js'
import { paintAuthorBackground }    from '../../author-background.js'
import { restoreAuthorBackground }  from '../../author-background.js'
import { userColour }              from '../../user-colour.js'

export class Authors
{

	private elements = new Set<HTMLElement>()

	clear(element: HTMLElement): void
	{
		if (this.elements.delete(element)) {
			restoreAuthorBackground(element, element)
		}
	}

	paint(element: HTMLElement, user: User): void
	{
		paintAuthorBackground(element, userColour(user))
		this.elements.add(element)
	}

	prune(keep: (element: HTMLElement) => boolean): void
	{
		for (const element of this.elements) {
			if (keep(element)) continue
			this.clear(element)
		}
	}

}
