import { EditableText } from './editable.js'
import type { Offsets } from './selection.js'
import { rangesOf } from './selection.js'

export interface Geometry
{
	caret: DOMRect
	selection: DOMRect[]
}

export function clipOf(control: HTMLElement, window: Window): DOMRect
{
	let clip = new DOMRect(0, 0, window.innerWidth, window.innerHeight)
	for (let element: HTMLElement | null = control; element && (element !== control.ownerDocument.body);
		element = element.parentElement) {
		const style = window.getComputedStyle(element)
		const textField = (element instanceof HTMLInputElement) || (element instanceof HTMLTextAreaElement)
		const clipX     = textField || (style.overflowX !== 'visible')
		const clipY     = textField || (style.overflowY !== 'visible')
		if (!clipX && !clipY) continue
		const rect = element.getBoundingClientRect()
		clip = intersect(clip, new DOMRect(
			clipX ? rect.left + element.clientLeft : clip.left,
			clipY ? rect.top + element.clientTop : clip.top,
			clipX ? element.clientWidth : clip.width,
			clipY ? element.clientHeight : clip.height
		))
	}
	return clip
}

export function intersect(first: DOMRect, second: DOMRect): DOMRect
{
	const left = Math.max(first.left, second.left)
	const top = Math.max(first.top, second.top)
	return new DOMRect(left, top,
		Math.max(0, Math.min(first.right, second.right) - left), Math.max(0, Math.min(first.bottom, second.bottom) - top))
}

function pixels(value: string): number
{
	return parseFloat(value) || 0
}

function caretHeight(style: CSSStyleDeclaration): number
{
	return pixels(style.lineHeight) || (pixels(style.fontSize) * 1.2)
}

function measureRanges(document: Document, offsets: Offsets, point: (offset: number) => [Node, number]): Geometry
{
	const range = document.createRange()
	const selection : DOMRect[] = []
	for (const { start, end } of rangesOf(offsets)) {
		range.setStart(...point(start))
		range.setEnd(...point(end))
		for (const rect of range.getClientRects()) {
			if (rect.width && rect.height) {
				selection.push(rect)
			}
		}
	}
	range.setStart(...point(offsets.focus))
	range.collapse(true)
	return { caret: range.getBoundingClientRect(), selection }
}

export function editableGeometry(control: HTMLElement, offsets: Offsets): Geometry
{
	const document = control.ownerDocument
	const text     = new EditableText(control)
	const geometry = measureRanges(document, offsets, offset => text.point(offset))
	const emptyLine = text.startsEmptyLine(offsets.focus)
	if (geometry.caret.height && !emptyLine) return geometry

	const bounds = control.getBoundingClientRect()
	const style  = document.defaultView!.getComputedStyle(control)
	const height = caretHeight(style)
	const x      = (style.direction === 'rtl')
		? bounds.right - pixels(style.borderRightWidth) - pixels(style.paddingRight)
		: bounds.left + pixels(style.borderLeftWidth) + pixels(style.paddingLeft)
	const top    = bounds.top + pixels(style.borderTopWidth) + pixels(style.paddingTop)
	let y = geometry.selection.at(-1)?.top ?? top
	if (emptyLine) {
		const breakRange = document.createRange()
		breakRange.setStart(...text.point(offsets.focus - 1))
		breakRange.setEnd(...text.point(offsets.focus))
		const previous = Array.from(breakRange.getClientRects()).filter(rect => rect.height > 0).at(-1)
		if (previous) {
			y = previous.top + height
		}
	}
	geometry.caret = new DOMRect(x, y, 0, height)
	return geometry
}

const typography = [
	'direction', 'font-family', 'font-feature-settings', 'font-kerning', 'font-optical-sizing', 'font-size',
	'font-size-adjust', 'font-stretch', 'font-style', 'font-variant', 'font-variation-settings', 'font-weight',
	'letter-spacing', 'tab-size', 'text-align', 'text-indent', 'text-transform', 'word-spacing'
]

export class TextControlMirror
{

	private readonly mirror: HTMLDivElement
	private readonly text: Text

	constructor(private document: Document)
	{
		this.mirror = document.createElement('div')
		this.text = document.createTextNode('')
		Object.assign(this.mirror.style, {
			border: '0', boxSizing: 'content-box', margin: '0', padding: '0', overflow: 'visible',
			pointerEvents: 'none', position: 'fixed', visibility: 'hidden'
		})
		this.mirror.setAttribute('aria-hidden', 'true')
		this.mirror.append(this.text)
		document.body.append(this.mirror)
	}

	destroy(): void
	{
		this.mirror.remove()
	}

	measure(control: HTMLInputElement | HTMLTextAreaElement, offsets: Offsets): Geometry
	{
		const rect      = control.getBoundingClientRect()
		const style     = this.document.defaultView!.getComputedStyle(control)
		const height    = caretHeight(style)
		const left      = pixels(style.paddingLeft)
		const right     = pixels(style.paddingRight)
		const top       = pixels(style.paddingTop)
		const bottom    = pixels(style.paddingBottom)
		const multiline = control instanceof HTMLTextAreaElement
		const startY    = multiline ? top : (control.clientHeight - height + top - bottom) / 2
		for (const property of typography) {
			this.mirror.style.setProperty(property, style.getPropertyValue(property))
		}
		Object.assign(this.mirror.style, {
			left         : (rect.left + pixels(style.borderLeftWidth) + left - control.scrollLeft) + 'px',
			lineHeight   : multiline ? style.lineHeight : (height + 'px'),
			overflowWrap : multiline ? style.overflowWrap : 'normal',
			top          : (rect.top + pixels(style.borderTopWidth) + startY - control.scrollTop) + 'px',
			whiteSpace   : multiline ? style.whiteSpace : 'pre',
			width        : Math.max(0, control.clientWidth - left - right) + 'px'
		})
		// A zero-width character gives empty fields and trailing blank lines a measurable baseline.
		this.text.data = (multiline || !control.value) ? (control.value + '\u200b') : control.value
		const geometry = measureRanges(this.document, offsets,
			offset => [this.text, Math.min(offset, control.value.length)])
		this.text.data = ''
		return geometry
	}

}
