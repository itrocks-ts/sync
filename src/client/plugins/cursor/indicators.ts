import type { CursorRange } from '../../../shared/protocol.js'
import type { User } from '../../../shared/protocol.js'
import { userColour } from '../../user-colour.js'
import { clipOf } from './geometry.js'
import { editableGeometry } from './geometry.js'
import { intersect } from './geometry.js'
import { TextControlMirror } from './geometry.js'
import type { Offsets } from './selection.js'

export type Target = {
	client: string
	control: HTMLElement
	user: User
} & ({ offset: number } | { ranges: readonly CursorRange[] })

interface Marker
{
	caret?: HTMLElement
	container: HTMLElement
	selection: HTMLElement[]
}

export class CursorIndicators
{

	private readonly document: Document
	private readonly window: Window
	private readonly abort = new AbortController()
	private readonly markers = new Map<string, Marker>()
	private readonly resize: ResizeObserver
	private controls = new Set<HTMLElement>()
	private mirror?: TextControlMirror
	private pending = 0

	constructor(document: Document, private kind: 'cursor' | 'range', private targets: () => Target[])
	{
		this.document = document
		this.window = document.defaultView!
		this.resize = new ResizeObserver(() => this.schedule())
		const options = { capture: true, passive: true, signal: this.abort.signal }
		this.window.addEventListener('scroll', () => this.schedule(), options)
		this.window.addEventListener('resize', () => this.schedule(), options)
	}

	destroy(): void
	{
		this.abort.abort()
		this.resize.disconnect()
		this.window.cancelAnimationFrame(this.pending)
		this.mirror?.destroy()
		for (const { container } of this.markers.values()) {
			container.remove()
		}
		this.markers.clear()
	}

	schedule(): void
	{
		if (this.pending) return
		this.pending = this.window.requestAnimationFrame(() => {
			this.pending = 0
			this.render()
		})
	}

	private render(): void
	{
		const targets = this.targets()
		const clients = new Set(targets.map(({ client }) => client))
		const controls = new Set(targets.map(({ control }) => control))
		for (const control of this.controls) {
			if (!controls.has(control)) {
				this.resize.unobserve(control)
			}
		}
		for (const control of controls) {
			if (!this.controls.has(control)) {
				this.resize.observe(control)
			}
		}
		this.controls = controls

		for (const [client, marker] of this.markers) {
			if (clients.has(client)) continue
			marker.container.remove()
			this.markers.delete(client)
		}
		for (const target of targets) {
			this.draw(target)
		}
	}

	private draw(target: Target): void
	{
		const { client, control, user } = target
		let marker = this.markers.get(client)
		if (!marker) {
			marker = this.create(user)
			this.markers.set(client, marker)
		}
		const { container, selection } = marker
		container.hidden = !control.isConnected || (control.checkVisibility?.({ visibilityProperty: true }) === false)
		if (container.hidden) return

		const clip    = clipOf(control, this.window)
		const offsets : Offsets = ('offset' in target)
			? { anchor: target.offset, focus: target.offset }
			: { anchor: 0, focus: 0, ranges: target.ranges }
		const geometry = ((control instanceof HTMLInputElement) || (control instanceof HTMLTextAreaElement))
			? (this.mirror ??= new TextControlMirror(this.document)).measure(control, offsets)
			: editableGeometry(control, offsets)
		if ('offset' in target) {
			const caret = marker.caret ??= this.createCaret(container)
			const start = Math.min(geometry.caret.left, clip.right - 2)
			const rect  = new DOMRect(start, geometry.caret.top, 2, geometry.caret.height)
			caret.hidden = (geometry.caret.left > clip.right + 1) || (geometry.caret.left < clip.left - 1)
			place(caret, intersect(rect, clip))
			return
		}
		const rectangles = geometry.selection.map(rect => intersect(rect, clip)).filter(rect => rect.width && rect.height)
		for (const [index, rect] of rectangles.entries()) {
			let block = selection[index]
			if (!block) {
				block = this.createBlock('itrocks-sync-cursor-selection')
				Object.assign(block.style, { background: 'currentColor', opacity: '0.25' })
				container.append(block)
				selection.push(block)
			}
			place(block, rect)
		}
		for (const block of selection.splice(rectangles.length)) {
			block.remove()
		}
	}

	private create(user: User): Marker
	{
		const container = this.document.createElement('span')
		container.className = 'itrocks-sync-' + this.kind
		container.setAttribute('aria-hidden', 'true')
		Object.assign(container.style, {
			color: userColour(user), position: 'fixed', pointerEvents: 'none', inset: '0',
			zIndex: (this.kind === 'cursor') ? '2147482999' : '2147482998'
		})
		this.document.body.append(container)
		return { container, selection: [] }
	}

	private createBlock(className: string): HTMLElement
	{
		const element = this.document.createElement('span')
		element.className = className
		element.style.position = 'absolute'
		return element
	}

	private createCaret(container: HTMLElement): HTMLElement
	{
		const caret = this.createBlock('itrocks-sync-cursor-caret')
		caret.style.background = 'currentColor'
		container.append(caret)
		if (!this.window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			caret.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: 1100, easing: 'steps(2, jump-none)', iterations: Infinity
			})
		}
		return caret
	}

}

function place(element: HTMLElement, rect: DOMRect): void
{
	Object.assign(element.style, {
		left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px'
	})
}
