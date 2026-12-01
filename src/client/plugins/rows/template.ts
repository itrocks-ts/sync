import type { Collection } from '../../collections.js'
import { cloneRow }        from './clone.js'

function adjacentTemplate(element: Element): HTMLTemplateElement | undefined
{
	for (const candidate of [element.nextElementSibling, element.previousElementSibling]) {
		if (candidate instanceof HTMLTemplateElement) return candidate
	}
	return undefined
}

export function cloneTemplate(collection: Collection, selector?: string): Element | undefined
{
	const { element } = collection
	const adjacent    = adjacentTemplate(element)
	const parent      = element.closest('table') ?? element.parentElement
	const model       = selector
		? element.ownerDocument.querySelector(selector)
		: adjacent ?? ((parent && (parent !== element)) ? adjacentTemplate(parent) : undefined)

	if (model instanceof HTMLTemplateElement) {
		const item = model.content.firstElementChild
		return item ? cloneRow(item, element.ownerDocument) : undefined
	}
	return model ? cloneRow(model, element.ownerDocument) : undefined
}
