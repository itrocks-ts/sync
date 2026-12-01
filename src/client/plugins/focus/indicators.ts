import type { User } from '../../../shared/protocol.js'
import { initials } from '../../user-colour.js'
import { userColour } from '../../user-colour.js'

interface Indicator
{
	badges : HTMLElement
	frame  : HTMLElement
	key    : string
	rect   : string
}

export class Indicators
{

	private abort = new AbortController()
	private frames = new Map<HTMLElement, Indicator>()
	private pending = 0
	private resize = new ResizeObserver(() => this.schedule())
	private window: Window

	constructor(private document: Document, private showBadges: boolean, private showBorder: boolean)
	{
		this.window = document.defaultView!
		const options = { capture: true, passive: true, signal: this.abort.signal }
		this.window.addEventListener('scroll', () => this.schedule(), options)
		this.window.addEventListener('resize', () => this.schedule(), options)
	}

	destroy(): void
	{
		this.abort.abort()
		this.resize.disconnect()
		this.window.cancelAnimationFrame(this.pending)
		for (const indicator of this.frames.values()) {
			indicator.frame.remove()
		}
		this.frames.clear()
	}

	target(control: HTMLElement, form: HTMLFormElement, item?: Element): HTMLElement
	{
		for (
			let element: HTMLElement | null = control;
			element && (element !== form) && (element !== this.document.body);
			element = element.parentElement
		) {
			if ((element === item) || element.matches('td, th, li')) return element
			if (hasBorder(this.window.getComputedStyle(element))) return element
		}
		return control
	}

	render(fields: ReadonlyMap<HTMLElement, User[]>): void
	{
		for (const [control, indicator] of this.frames) {
			if (fields.has(control)) continue
			this.resize.unobserve(control)
			indicator.frame.remove()
			this.frames.delete(control)
		}
		for (const [control, users] of fields) {
			let indicator = this.frames.get(control)
			if (!indicator) {
				indicator = this.create()
				this.frames.set(control, indicator)
				this.resize.observe(control)
			}
			const key = JSON.stringify(users.map(user => [user.id, user.name]))
			if (indicator.key === key) continue
			indicator.key = key

			if (this.showBadges) {
				indicator.badges.replaceChildren(...users.map(user => this.badge(user)))
			}
			if (this.showBorder) {
				this.border(indicator.frame, users.map(userColour))
			}
		}
		if (this.frames.size) {
			this.schedule()
		}
	}

	private badge(user: User): HTMLElement
	{
		const badge = this.document.createElement('span')
		badge.className   = 'itrocks-sync-badge'
		badge.textContent = initials(user)
		badge.title       = user.name
		badge.setAttribute('aria-label', user.name)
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

	private border(frame: HTMLElement, colours: string[]): void
	{
		if (colours.length === 1) {
			frame.style.background = ''
			frame.style.border     = '2px solid ' + colours[0]
			return
		}
		const horizontal = stripes(colours, 'right')
		const vertical   = stripes(colours, 'bottom')
		frame.style.border     = 'none'
		frame.style.background = [
			horizontal + ' top / 100% 2px no-repeat',
			horizontal + ' bottom / 100% 2px no-repeat',
			vertical + ' left / 2px 100% no-repeat',
			vertical + ' right / 2px 100% no-repeat'
		].join(',')
	}

	private create(): Indicator
	{
		const frame  = this.document.createElement('span')
		const badges = this.document.createElement('span')
		frame.className = 'itrocks-sync-focus'
		Object.assign(frame.style, {
			boxSizing     : 'border-box',
			pointerEvents : 'none',
			position      : 'fixed',
			zIndex        : '2147483000'
		})
		Object.assign(badges.style, {
			bottom    : '100%',
			display   : 'flex',
			gap       : '1px',
			position  : 'absolute',
			right     : '-2px'
		})
		frame.append(badges)
		this.document.body.append(frame)
		return { badges, frame, key: '', rect: '' }
	}

	private schedule(): void
	{
		if (this.pending || !this.frames.size) return
		this.pending = this.window.requestAnimationFrame(() => {
			this.pending = 0
			const geometry = [...this.frames].map(([control, indicator]) => ({
				indicator,
				rect: control.getBoundingClientRect(),
				visible: control.checkVisibility?.({ visibilityProperty: true }) ?? true
			}))
			for (const { indicator, rect, visible } of geometry) {
				const { frame } = indicator
				const key = JSON.stringify([visible, rect.left, rect.top, rect.width, rect.height])
				if (indicator.rect === key) continue
				indicator.rect = key
				frame.hidden = !visible || !rect.width || !rect.height
				Object.assign(frame.style, {
					left   : rect.left + 'px',
					top    : rect.top + 'px',
					width  : rect.width + 'px',
					height : rect.height + 'px'
				})
			}
		})
	}

}

function hasBorder(style: CSSStyleDeclaration): boolean
{
	return ['top', 'right', 'bottom', 'left'].some(side => {
		const border = 'border-' + side + '-'
		const type   = style.getPropertyValue(border + 'style')
		const color  = style.getPropertyValue(border + 'color')
		return (type !== 'none') && (type !== 'hidden') && (parseFloat(style.getPropertyValue(border + 'width')) > 0)
			&& (color !== 'transparent') && !/^rgba\([^)]*,\s*0\)$/.test(color)
	})
}

function stripes(colours: string[], direction: string): string
{
	const stops = colours.map((colour, index) => colour + ' ' + (index * 12) + 'px ' + ((index + 1) * 12) + 'px')
	return 'repeating-linear-gradient(to ' + direction + ', ' + stops.join(', ') + ')'
}
