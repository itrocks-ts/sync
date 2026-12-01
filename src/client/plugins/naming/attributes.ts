import type { NamingIndex } from './algorithm.js'

export interface ElementNames
{
	attributes: Record<string, string>
	index: number
	key: string
	occurrence: number
	tag: string
}

const references = [
	'aria-activedescendant',
	'aria-controls',
	'aria-describedby',
	'aria-details',
	'aria-errormessage',
	'aria-flowto',
	'aria-labelledby',
	'aria-owns',
	'commandfor',
	'for',
	'form',
	'headers',
	'href',
	'list',
	'popovertarget'
]
const attributes = [...references, 'id', 'name']

export function applyNames(row: Element, names: readonly ElementNames[]): void
{
	const elements = rowElements(row)
	const matches  = new Map<string, Element[]>()
	for (const element of elements) {
		const key   = elementKey(element)
		const group = matches.get(key)
		if (group) {
			group.push(element)
		}
		else {
			matches.set(key, [element])
		}
	}

	for (const { attributes, index, key, occurrence, tag } of names) {
		const element = matches.get(key)?.[occurrence] ?? elements[index]
		if (element?.localName !== tag) continue
		for (const [attribute, value] of Object.entries(attributes)) {
			if (element.getAttribute(attribute) !== value) {
				element.setAttribute(attribute, value)
			}
		}
	}
}

export function controlNames(row: Element): string[]
{
	return rowElements(row).flatMap(element => element.getAttribute('name') || [])
}

export function indexOverlaps(row: Element, names: ReadonlySet<string>, naming: NamingIndex): boolean
{
	return controlNames(row).some(name => names.has(name) && isIndex(name, naming))
}

export function namesOverlap(row: Element, names: ReadonlySet<string>, ids: ReadonlySet<string>): boolean
{
	return rowElements(row).some(element => names.has(element.getAttribute('name') ?? '')
		|| ids.has(element.id))
}

export function parseNames(value: unknown): ElementNames[] | undefined
{
	if (!Array.isArray(value)) return
	const names: ElementNames[] = []
	for (const entry of value) {
		if (
			!entry || (typeof entry !== 'object')
			|| (typeof entry.tag !== 'string') || (typeof entry.key !== 'string')
			|| !Number.isSafeInteger(entry.index) || (entry.index < 0)
			|| !Number.isSafeInteger(entry.occurrence) || (entry.occurrence < 0)
			|| !entry.attributes || (typeof entry.attributes !== 'object')
		) return

		const properties = Object.fromEntries(Object.entries(entry.attributes).filter(([attribute, value]) =>
			attributes.includes(attribute) && (typeof value === 'string')
			&& ((attribute !== 'href') || value.startsWith('#')))) as Record<string, string>
		names.push({
			attributes: properties,
			index: entry.index,
			key: entry.key,
			occurrence: entry.occurrence,
			tag: entry.tag
		})
	}

	return names
}

export function readNames(row: Element): ElementNames[]
{
	const names: ElementNames[] = []
	const occurrences = new Map<string, number>()
	for (const [index, element] of rowElements(row).entries()) {
		const key        = elementKey(element)
		const occurrence = occurrences.get(key) ?? 0
		const values     = readAttributes(element)
		occurrences.set(key, occurrence + 1)
		if (Object.keys(values).length) {
			names.push({ attributes: values, index, key, occurrence, tag: element.localName })
		}
	}

	return names
}

export function rememberNames(row: Element, names: Set<string>, ids: Set<string>): void
{
	for (const element of rowElements(row)) {
		const name = element.getAttribute('name')
		if (name) {
			names.add(name)
		}
		if (element.id) {
			ids.add(element.id)
		}
	}
}

export function renameRow(
	row: Element, naming: NamingIndex | undefined, collisions: ReadonlySet<string>, id: string
): void
{
	const changed  = new Map<string, string>()
	const elements = rowElements(row)
	const reserved = new Set([...collisions, ...elements.map(element => element.id)])
	for (const element of elements) {
		const name = element.getAttribute('name')
		if (naming && name && isIndex(name, naming)) {
			element.setAttribute('name', indexedValue(name, naming.prefix.length, naming))
		}
		if (!element.id) continue

		const previous  = element.id
		const collision = collisions.has(previous)
		const indexed   = naming && indexedId(previous, naming, collision)
		const expected  = indexed ?? previous
		const next      = (collision || (expected !== previous)) && reserved.has(expected)
			? uniqueId(expected, id, reserved)
			: expected
		if (next !== previous) {
			element.id = next
			reserved.add(next)
			changed.set(previous, next)
		}
	}
	for (const element of elements) {
		for (const attribute of references) {
			const value = element.getAttribute(attribute)
			if (!value) continue
			const next = (attribute === 'href')
				? replaceAnchor(value, changed)
				: value.replace(/[^\s]+/g, key => changed.get(key) ?? key)
			if (next !== value) {
				element.setAttribute(attribute, next)
			}
		}
	}
}

function elementKey(element: Element): string
{
	const identity = element.getAttribute('name') ?? element.getAttribute('id') ?? element.getAttribute('for')
	return element.localName + '#' + (identity?.replace(/(^|[.\[\]_-])\d+(?=$|[.\[\]_-])/g, '$1*') ?? '')
}

function indexedId(value: string, naming: NamingIndex, collision: boolean): string | undefined
{
	const parts = [...value.matchAll(/[^.\[\]_-]+/g)]
	const scope = naming.prefix.match(/[^.\[\]_-]+/g) ?? []
	const slots = parts.filter(part => part[0] === naming.previous)
	const slot  = parts.find((part, index) => (part[0] === naming.previous)
		&& (index >= scope.length)
		&& scope.every((label, offset) => label === parts[index - scope.length + offset][0]))
		?? ((collision && (slots.length === 1)) ? slots[0] : undefined)
	if (slot) {
		return indexedValue(value, slot.index, naming)
	}
}

function indexedValue(value: string, offset: number, naming: NamingIndex): string
{
	return value.slice(0, offset) + naming.index + value.slice(offset + naming.previous.length)
}

function isIndex(value: string, naming: NamingIndex): boolean
{
	const prefix = naming.prefix + naming.previous
	if (!value.startsWith(prefix)) return false
	const suffix = value.slice(prefix.length)
	return naming.prefix.endsWith('[')
		? suffix.startsWith(']')
		: ((suffix === '') || /^[.\[]/.test(suffix))
}

function readAttributes(element: Element): Record<string, string>
{
	const values: Record<string, string> = {}
	for (const attribute of attributes) {
		const value = element.getAttribute(attribute)
		if ((value !== null) && ((attribute !== 'href') || value.startsWith('#'))) {
			values[attribute] = value
		}
	}

	return values
}

function replaceAnchor(value: string, changed: ReadonlyMap<string, string>): string
{
	if (!value.startsWith('#')) return value
	const id = changed.get(value.slice(1))
	return id ? ('#' + id) : value
}

function rowElements(row: Element): Element[]
{
	return [row, ...row.querySelectorAll('*')]
}

function uniqueId(previous: string, row: string, collisions: ReadonlySet<string>): string
{
	const prefix = previous + '-' + row.replace(/[^a-z\d_-]/gi, '_')
	let   suffix = ''
	let   index  = 0
	while (collisions.has(prefix + suffix)) {
		index ++
		suffix = '-' + index
	}

	return prefix + suffix
}
