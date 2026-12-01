import type { CursorRange }    from '../../../shared/protocol.js'
import { EditableText }       from './editable.js'

export interface Offsets
{
	anchor : number
	focus  : number
	ranges?: readonly CursorRange[]
}

export function rangesOf(selection: Offsets | undefined): readonly CursorRange[]
{
	if (!selection) return []
	const { anchor, focus, ranges } = selection
	if (ranges) return ranges
	return (anchor === focus) ? [] : [{ start: Math.min(anchor, focus), end: Math.max(anchor, focus) }]
}

export function isCursorControl(control: HTMLElement): boolean
{
	if (control instanceof HTMLTextAreaElement) return true
	if (control instanceof HTMLInputElement) {
		return (control.type !== 'password') && (control.selectionStart !== null)
	}
	return control.isContentEditable && control.hasAttribute('contenteditable')
}

export function selectionOf(control: HTMLElement, multiple = true): Offsets | undefined
{
	if (!isCursorControl(control)) return
	if ((control instanceof HTMLInputElement) || (control instanceof HTMLTextAreaElement)) {
		const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = control
		if ((start !== null) && (end !== null)) {
			return (direction === 'backward') ? { anchor: end, focus: start } : { anchor: start, focus: end }
		}
		return
	}
	const selection = control.ownerDocument.getSelection()
	if (!selection?.anchorNode || !selection.focusNode || !control.contains(selection.focusNode)
		|| !control.contains(selection.anchorNode)) return

	const text   = new EditableText(control)
	const anchor = text.offset(selection.anchorNode, selection.anchorOffset)
	const focus  = text.offset(selection.focusNode, selection.focusOffset)
	if ((anchor === undefined) || (focus === undefined)) return
	if (!multiple || (selection.rangeCount <= 1)) return { anchor, focus }

	const ranges: CursorRange[] = []
	for (let index = 0; index < selection.rangeCount; index ++) {
		const range = selection.getRangeAt(index)
		const start = text.offset(range.startContainer, range.startOffset)
		const end   = text.offset(range.endContainer, range.endOffset)
		if ((start !== undefined) && (end !== undefined) && (start < end)) {
			ranges.push({ start, end })
		}
	}
	return { anchor, focus, ranges }
}
