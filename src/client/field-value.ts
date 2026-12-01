import type { FieldValue } from '../shared/field-update.js'

export type { FieldValue } from '../shared/field-update.js'

export type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLElement

export const controlSelector = 'input, select, textarea, [contenteditable]:not([contenteditable="false"])'

export function isControl(node: Element): node is Control
{
	if (!(node instanceof HTMLElement) || !node.matches(controlSelector)) return false
	return !(node instanceof HTMLInputElement)
		|| !['button', 'file', 'hidden', 'image', 'password', 'reset', 'submit'].includes(node.type)
}

export function readValue(control: Control): FieldValue
{
	if (control instanceof HTMLSelectElement) {
		if (control.multiple) {
			return Array.from(control.selectedOptions, option => option.value)
		}
		return (control.selectedIndex < 0) ? null : control.value
	}
	if (control instanceof HTMLInputElement) {
		if (control.type === 'checkbox') return control.checked
		if (control.type === 'radio') {
			return control.checked ? control.value : null
		}
		return control.value
	}
	if (control instanceof HTMLTextAreaElement) return control.value
	return control.innerText
}

export function writeValue(control: Control, value: FieldValue): void
{
	if (control instanceof HTMLSelectElement) {
		if (control.multiple && Array.isArray(value)) {
			const selected = new Set(value)
			for (const option of control.options) {
				option.selected = selected.has(option.value)
			}
		}
		else if ((typeof value === 'string') || (value === null)) {
			if (value === null) {
				control.selectedIndex = -1
			}
			else {
				control.value = value
			}
		}
		return
	}
	if (control instanceof HTMLInputElement) {
		if (control.type === 'checkbox') {
			if (typeof value === 'boolean') {
				control.checked = value
			}
			return
		}
		if (control.type === 'radio') {
			control.checked = value === control.value
			return
		}
	}
	if (typeof value !== 'string') return
	if ((control instanceof HTMLInputElement) || (control instanceof HTMLTextAreaElement)) {
		if (control.value === value) return
		const start     = control.selectionStart
		const end       = control.selectionEnd
		const direction = control.selectionDirection

		control.value = value
		if ((start !== null) && (end !== null)) {
			control.setSelectionRange(start, end, direction ?? undefined)
		}
		return
	}
	if (control.innerText === value) return
	writeEditable(control, value)
}

function writeEditable(control: HTMLElement, value: string): void
{
	const selection = control.ownerDocument.getSelection()
	const anchor    = offsetIn(control, selection?.anchorNode ?? null, selection?.anchorOffset ?? 0)
	const focus     = offsetIn(control, selection?.focusNode ?? null, selection?.focusOffset ?? 0)

	control.innerText = value
	if (!selection || (anchor === null) || (focus === null)) return

	const position = (offset: number): [Node, number] => {
		const walker = control.ownerDocument.createTreeWalker(control, NodeFilter.SHOW_TEXT)
		let node = walker.nextNode()
		while (node) {
			const length = node.textContent?.length ?? 0
			if (offset <= length) return [node, offset]
			offset -= length + Number(node.nextSibling?.nodeName === 'BR')
			node = walker.nextNode()
		}
		return [control, control.childNodes.length]
	}
	const [anchorNode, anchorOffset] = position(anchor)
	const [focusNode, focusOffset]   = position(focus)
	selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
}

function offsetIn(control: HTMLElement, node: Node | null, offset: number): number | null
{
	if (!node || !control.contains(node)) return null
	const range = control.ownerDocument.createRange()
	range.selectNodeContents(control)
	range.setEnd(node, offset)
	return range.toString().length
}
