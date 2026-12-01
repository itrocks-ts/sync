import type { CursorRange } from '../../../shared/protocol.js'
import { targetControl }    from '../../field-address.js'
import { clipOf }           from './geometry.js'
import { editableGeometry } from './geometry.js'
import { TextControlMirror } from './geometry.js'
import { isCursorControl }  from './selection.js'
import type { Offsets }     from './selection.js'
import { rangesOf }        from './selection.js'
import { selectionOf }     from './selection.js'

interface Options
{
	className?      : string
	multiple?       : boolean
	rememberOnBlur? : boolean
	signal?         : AbortSignal
}

export interface SelectionSource
{
	read(): { control: HTMLElement, focused: boolean, offsets: Offsets } | undefined
	subscribe(listener: () => void, signal: AbortSignal): void
}

const navigationKeys = new Set([
	'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Escape', 'Home', 'PageDown', 'PageUp', 'Tab'
])

function mergeRanges(first: readonly CursorRange[], second: readonly CursorRange[]): CursorRange[]
{
	const sorted = [...first, ...second].sort((left, right) => left.start - right.start)
	const merged: CursorRange[] = []
	for (const range of sorted) {
		const last = merged.at(-1)
		if (last && (range.start <= last.end)) {
			last.end = Math.max(last.end, range.end)
		}
		else {
			merged.push({ ...range })
		}
	}
	return merged
}

function subtractRanges(ranges: readonly CursorRange[], covered: readonly CursorRange[]): readonly CursorRange[]
{
	let remaining = ranges
	for (const { start, end } of covered) {
		remaining = remaining.flatMap(range => {
			if ((range.end <= start) || (range.start >= end)) return [range]
			const portions: CursorRange[] = []
			if (range.start < start) {
				portions.push({ start: range.start, end: start })
			}
			if (range.end > end) {
				portions.push({ start: end, end: range.end })
			}
			return portions
		})
	}
	return remaining
}

export function trackTextSelection(form: HTMLFormElement, options: Options = {}): SelectionSource & {
	show(active: boolean): void
}
{
	const { className, multiple = true, rememberOnBlur, signal } = options
	const document = form.ownerDocument
	const view     = document.defaultView!
	const events   = new EventTarget()
	let   control: HTMLElement | undefined
	let   layer: HTMLElement | undefined
	let   mirror: TextControlMirror | undefined
	let   native: Offsets | undefined
	let   retained: readonly CursorRange[] = []
	let   scheduled = false
	let   selection: Offsets | undefined
	let   visible = true
	let   windowBlurred = false

	signal?.addEventListener('abort', () => {
		layer?.remove()
		mirror?.destroy()
	}, { once: true })

	function begin(event: PointerEvent): void
	{
		if (!multiple || !event.isPrimary || (event.button !== 0)) return
		const target = targetControl(event.target)
		if (!target || !form.contains(target)) return
		retained = ((target === control) && isCursorControl(target) && (event.ctrlKey || event.metaKey))
			? rangesOf(selection ?? selectionOf(target))
			: []
	}

	function capture(event?: Event): void
	{
		const inactive = windowBlurred || !document.hasFocus()
		const focused  = inactive ? undefined : targetControl(document.activeElement)
		const active   = (focused && isCursorControl(focused)) ? focused : (controlWithNativeRanges() ?? focused)
		if (!active || !form.contains(active)) {
			if (!inactive && !rememberOnBlur && !hasMultipleRanges()) {
				forget()
			}
			notify()
			schedule()
			return
		}
		if (active !== control) {
			forget(active)
		}
		if ((event?.type === 'input') || ((event instanceof KeyboardEvent) && navigationKeys.has(event.key))) {
			retained = []
		}
		native = selectionOf(active, multiple)
		if (native) {
			selection = retained.length ? { ...native, ranges: mergeRanges(retained, rangesOf(native)) } : native
		}
		else if (!rememberOnBlur && !retained.length) {
			selection = undefined
		}
		notify()
		schedule()
	}

	function controlWithNativeRanges(): HTMLElement | undefined
	{
		if (!multiple) return
		const selection = document.getSelection()
		if (!selection || (selection.rangeCount < 2)) return
		const node   = selection.focusNode
		const target = targetControl((node instanceof Element) ? node : (node?.parentElement ?? null))
		if (target?.isContentEditable && form.contains(target)) return target
	}

	function forget(next?: HTMLElement): void
	{
		control = next
		native = undefined
		retained = []
		selection = undefined
	}

	function blur(): void
	{
		windowBlurred = true
		if (hasMultipleRanges()) {
			retained = rangesOf(selection)
		}
		notify()
		schedule()
	}

	function focus(): void
	{
		windowBlurred = false
		capture()
	}

	function geometry(control: HTMLElement, offsets: Offsets)
	{
		if ((control instanceof HTMLInputElement) || (control instanceof HTMLTextAreaElement)) {
			mirror ??= new TextControlMirror(document)
			return mirror.measure(control, offsets)
		}
		return editableGeometry(control, offsets)
	}

	function hasMultipleRanges(): boolean
	{
		return multiple && ((selection?.ranges?.length ?? 0) > 1)
	}

	function isFocused(): boolean
	{
		return !!control && !windowBlurred && document.hasFocus() && (targetControl(document.activeElement) === control)
	}

	function notify(): void
	{
		events.dispatchEvent(new Event('change'))
	}

	function schedule(): void
	{
		if (scheduled || signal?.aborted || (!layer && !rememberOnBlur && !retained.length)) return
		scheduled = true
		queueMicrotask(() => {
			scheduled = false
			if (!signal?.aborted) {
				update()
			}
		})
	}

	function update(): void
	{
		const focused = isFocused()
		if (
			!visible || !selection || !control?.isConnected
			|| (!focused && !rememberOnBlur && !hasMultipleRanges())
			|| (control.checkVisibility?.({ visibilityProperty: true }) === false)
		) {
			if (layer) layer.hidden = true
			return
		}
		// The browser already paints its native ranges while the field is focused.
		const offsets = focused
			? { ...selection, ranges: subtractRanges(selection.ranges ?? [], rangesOf(native)) }
			: selection
		const bounds = clipOf(control, view)
		if (!bounds.width || !bounds.height || (focused && !offsets.ranges?.length)) {
			if (layer) layer.hidden = true
			return
		}
		const { caret, selection: rectangles } = geometry(control, offsets)
		const blocks = (rectangles.length || focused) ? rectangles : [caret]
		if (!layer) {
			layer = document.createElement('div')
			layer.className = className ?? 'itrocks-sync-local-selection'
			layer.setAttribute('aria-hidden', 'true')
			if (!className) {
				Object.assign(layer.style, {
					overflow: 'hidden', pointerEvents: 'none', position: 'fixed', zIndex: '2147482998'
				})
			}
			document.body.append(layer)
		}
		layer.replaceChildren(...blocks.map(rect => {
			const block = document.createElement('span')
			block.className = rectangles.length ? 'range' : 'caret'
			if (!className) {
				Object.assign(block.style, { position: 'absolute', background: 'Highlight', opacity: '0.35' })
			}
			Object.assign(block.style, {
				height : rect.height + 'px',
				left   : (rect.left - bounds.x) + 'px',
				top    : (rect.top - bounds.y) + 'px',
				width  : (rectangles.length ? rect.width : 1) + 'px'
			})
			return block
		}))
		Object.assign(layer.style, {
			height: bounds.height + 'px', left: bounds.x + 'px', top: bounds.y + 'px', width: bounds.width + 'px'
		})
		layer.hidden = false
	}

	const captured = { capture: true, signal }
	document.addEventListener('pointerdown', begin, captured)
	for (const event of ['focusin', 'focusout', 'input', 'keyup', 'pointerup', 'select', 'selectionchange']) {
		document.addEventListener(event, capture, captured)
	}
	view.addEventListener('blur', blur, { signal })
	view.addEventListener('focus', focus, { signal })
	for (const event of ['resize', 'scroll']) {
		view.addEventListener(event, schedule, captured)
	}
	capture()

	return {
		read() {
			const focused = !!rememberOnBlur || isFocused()
			if (!focused && !hasMultipleRanges()) return
			if (control && selection && form.contains(control)) {
				return { control, focused, offsets: selection }
			}
		},
		show(active) {
			visible = active
			schedule()
		},
		subscribe(listener, signal) {
			events.addEventListener('change', listener, { signal })
		}
	}
}
