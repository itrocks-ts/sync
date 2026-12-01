
interface Background
{
	value    : string
	priority : string
	applied  : string
}

const backgrounds = new WeakMap<HTMLElement, Background>()

export function paintAuthorBackground(element: HTMLElement, colour: string): void
{
	let saved   = backgrounds.get(element)
	const value = 'color-mix(in srgb, ' + colour + ' 16%, white)'
	if (!saved || (element.style.getPropertyValue('background-color') !== saved.applied)) {
		saved = {
			value    : element.style.getPropertyValue('background-color'),
			priority : element.style.getPropertyPriority('background-color'),
			applied  : ''
		}
		backgrounds.set(element, saved)
	}
	if (element.style.getPropertyValue('background-color') !== value) {
		element.style.setProperty('background-color', value)
		saved.applied = element.style.getPropertyValue('background-color')
	}
}

export function restoreAuthorBackground(model: Element, clone: Element): void
{
	if (!(model instanceof HTMLElement) || !(clone instanceof HTMLElement)) return
	const saved = backgrounds.get(model)
	if (saved && (clone.style.getPropertyValue('background-color') === saved.applied)) {
		clone.style.setProperty('background-color', saved.value, saved.priority)
	}
	if (model === clone) {
		backgrounds.delete(model)
	}
}
