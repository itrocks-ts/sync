import { restoreAuthorBackground } from '../../author-background.js'
import { keyAttribute }    from '../../collections.js'
import { rowKeyInput }      from '../../collections.js'
import { controlSelector } from '../../field-value.js'

const references = [
	'aria-activedescendant', 'aria-controls', 'aria-describedby', 'aria-details', 'aria-errormessage',
	'aria-flowto', 'aria-labelledby', 'aria-owns', 'for', 'headers', 'list', 'popovertarget'
]

function clearValues(row: Element): void
{
	const controls = [...row.querySelectorAll(controlSelector)]
	if (row.matches(controlSelector)) controls.unshift(row)

	for (const control of controls) {
		if (control instanceof HTMLInputElement) {
			if ((control.type === 'checkbox') || (control.type === 'radio')) {
				control.defaultChecked = false
				control.checked        = false
				control.indeterminate  = false
			}
			else if (!['button', 'image', 'reset', 'submit'].includes(control.type)) {
				control.defaultValue = ''
				control.value        = ''
			}
		}
		else if (control instanceof HTMLTextAreaElement) {
			control.defaultValue = ''
			control.value        = ''
		}
		else if (control instanceof HTMLSelectElement) {
			for (const option of control.options) {
				option.defaultSelected = false
				option.selected        = false
			}
			control.selectedIndex = -1
		}
		else {
			control.textContent = ''
		}
	}
}

export function cloneRow(model: Element, document = model.ownerDocument): Element
{
	const clone    = document.importNode(model, true)
	const source   = [model, ...model.querySelectorAll('*')]
	const elements = [clone, ...clone.querySelectorAll('*')]

	elements.forEach((element, index) => restoreAuthorBackground(source[index], element))
	return clone
}

export function prepareClone(row: Element, id: string, key?: string, managedNaming = false): Element
{
	clearValues(row)
	const businessId = resetIdentity(row, id, key)
	if (!managedNaming) scopeReferences(row, id, businessId)
	return row
}

function resetIdentity(row: Element, id: string, selector?: string): Element | undefined
{
	const value   = id.startsWith('key:') ? id.slice(4) : ''
	const target  = selector
		? (row.matches(selector) ? row : row.querySelector(selector))
		: rowKeyInput(row)
	const source  = selector ? target ?? row : row
	const named   = selector && keyAttribute(selector)
	const key     = named || (source.hasAttribute('data-key') ? 'data-key' : undefined)
		|| (source.hasAttribute('data-id') ? 'data-id' : undefined)

	row.removeAttribute('data-id')
	row.removeAttribute('data-key')

	if (key) {
		if (value) source.setAttribute(key, value)
		else source.removeAttribute(key)
		if (selector) {
			return (key === 'id') ? source : undefined
		}
	}
	if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
		target.defaultValue = value
		target.value        = value
	}
	else if (target instanceof HTMLSelectElement) {
		for (const option of target.options) {
			option.defaultSelected = !!value && (option.value === value)
		}
		target.value = value
	}
	else if (target && !target.children.length) {
		target.textContent = value
	}
	return undefined
}

function scopeReferences(row: Element, id: string, businessId?: Element): void
{
	const elements    = [row, ...row.querySelectorAll('*')]
	const identifiers = new Map<string, string>()
	const used        = new Set<string>()

	for (const element of elements) {
		if (!element.id || (element === businessId)) continue

		const original = element.id
		const base     = original + '-sync-' + id.replace(/[^\w-]/g, '_')
		let   suffix   = 1
		let   scoped   = base

		while (used.has(scoped) || row.ownerDocument.getElementById(scoped)) {
			scoped = base + '-' + suffix ++
		}
		if (!identifiers.has(original)) identifiers.set(original, scoped)
		used.add(scoped)
		element.id = scoped
	}

	for (const element of elements) {
		for (const attribute of references) {
			const value = element.getAttribute(attribute)
			if (!value) continue

			const next = value.split(/\s+/).map(target => identifiers.get(target) ?? target).join(' ')
			if (next !== value) element.setAttribute(attribute, next)
		}
		const href = element.getAttribute('href')
		const target = href?.startsWith('#') ? identifiers.get(href.slice(1)) : undefined
		if (target) element.setAttribute('href', '#' + target)
	}
}
