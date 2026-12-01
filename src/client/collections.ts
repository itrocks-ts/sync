import type { FieldValue } from './field-value.js'
import { domPath }         from './identity.js'
import { newId }           from './identity.js'

export interface Collection
{
	readonly id:      string
	readonly element: Element
	readonly initial: readonly string[]
	readonly options: CollectionOptions
	affected(records: readonly MutationRecord[]): boolean
	contains(row: Element): boolean
	items(): Element[]
}

export interface CollectionOptions
{
	create?:  string | ((collection: Element, row: RowCreation) => unknown)
	items?:   string
	key?:     string
	naming?:  (row: Element, collection: Element) => void
	selector: string
}

interface CollectionState extends Collection
{
	aliases: ReadonlyMap<string, string>
	creators: Map<string, string>
	direct: string | undefined
	rows: Map<string, WeakRef<Element>>
}

export interface RowCreation
{
	after:      string | null
	collection: string
	row:        string
	values:     Record<string, FieldValue>
}

interface RowIdentity
{
	collection: string
	id:         string
}

const automaticOption = Object.freeze({ selector: 'tbody, ol, ul' })
const itemTags        = new Map([['ol', 'li'], ['tbody', 'tr'], ['tfoot', 'tr'], ['thead', 'tr'], ['ul', 'li']])
const rowKeyNames      = ':is([name$=".id"], [name$="[id]"])'

export const autoCollections: readonly Readonly<CollectionOptions>[] = Object.freeze([automaticOption])

function aliasesEqual(first: ReadonlyMap<string, string>, second: ReadonlyMap<string, string>): boolean
{
	if (first.size !== second.size) return false
	for (const [from, to] of first) {
		if (second.get(from) !== to) return false
	}
	return true
}

function automaticCollection(element: Element): boolean
{
	return (element.localName === 'tbody')
		|| !!element.querySelector('input, select, textarea, [contenteditable]')
		|| (element.nextElementSibling?.localName === 'template')
		|| (element.previousElementSibling?.localName === 'template')
}

function collectionPath(element: Element, form: HTMLFormElement, identifiers: ReadonlyMap<string, number>): string
{
	for (let root: Element | null = element; root && (root !== form); root = root.parentElement) {
		if (root.id && (identifiers.get(root.id) === 1)) {
			return JSON.stringify([root.id, domPath(element, root)])
		}
	}
	return domPath(element, form)
}

export function keyAttribute(selector: string): string | undefined
{
	return selector.match(/\[(data-[\w-]+|id)(?=[\s~=|^$*\]])/)?.[1]
}

function isDirectItem(element: Element, tag: string): boolean
{
	return (tag === '*') || (element.localName === tag)
}

function keyValue(element: Element, selector: string): string | undefined
{
	const attribute = keyAttribute(selector)
	const value     = (attribute ? element.getAttribute(attribute) : undefined)
		?? (element as Partial<HTMLInputElement>).value
		?? element.getAttribute('data-key')
		?? element.getAttribute('data-id')
		?? element.textContent
	return value?.trim() || undefined
}

export function rowKeyInput(row: Element): HTMLInputElement | null
{
	return row.querySelector<HTMLInputElement>('input[type=hidden]' + rowKeyNames)
		?? row.querySelector<HTMLInputElement>('input' + rowKeyNames)
}

export class Collections
{

	managedNaming   = false
	managedRowOrder = false

	#byElement = new Map<Element, CollectionState>()
	#byId      = new Map<string, CollectionState>()
	#rows      = new WeakMap<Element, RowIdentity>()
	#revision  = 0

	constructor(
		readonly form: HTMLFormElement,
		readonly options: readonly CollectionOptions[],
		readonly client: string
	) {
		this.#refresh(true)
	}

	adopt(collection: Collection, row: Element, id: string, creator: string): void
	{
		const state     = this.#byId.get(collection.id)
		const canonical = this.canonical(collection.id, id)

		this.#rows.set(row, { collection: collection.id, id })
		if (state && !state.creators.has(id)) state.creators.set(id, creator)
		state?.rows.set(canonical, new WeakRef(row))
	}

	businessKey(collection: Collection, row: Element): string | undefined
	{
		const { key } = collection.options
		if (key) {
			const target = row.matches(key) ? row : row.querySelector(key)
			return target ? keyValue(target, key) : undefined
		}

		const attribute = row.getAttribute('data-key') ?? row.getAttribute('data-id')
		if (attribute?.trim()) {
			return attribute.trim()
		}

		return rowKeyInput(row)?.value.trim() || undefined
	}

	canonical(collection: string, id: string): string
	{
		return this.#byId.get(collection)?.aliases.get(id) ?? id
	}

	creator(collection: string, id: string): string | undefined
	{
		const state = this.#byId.get(collection)
		if (!state) return undefined

		const owner = state.creators.get(id)
		if (owner) return owner

		const row = state.rows.get(this.canonical(collection, id))?.deref()
		return row ? state.creators.get(this.rawIdentity(state, row)) : undefined
	}

	findRow(collection: string, id: string): Element | undefined
	{
		const state = this.#byId.get(collection)
		if (!state) return undefined

		id = this.canonical(collection, id)
		const known = state.rows.get(id)?.deref()
		if (known && state.contains(known)) return known

		const match = state.items().find(row => this.identify(state, row) === id)
		if (match) state.rows.set(id, new WeakRef(match))
		return match
	}

	get(collection: string): Collection | undefined
	{
		return this.#byId.get(collection)
	}

	identify(collection: Collection, row: Element): string
	{
		return this.canonical(collection.id, this.rawIdentity(collection, row))
	}

	locate(control: Element): { collection: string; row: string; raw: string; element: Element } | undefined
	{
		let child: Element | undefined
		for (let node: Element | null = control; node && (node !== this.form); node = node.parentElement) {
			const state = this.#byElement.get(node)
			if (state) {
				const element = state.direct
					? (child && isDirectItem(child, state.direct) ? child : undefined)
					: state.items().find(row => row.contains(control))
				if (element) {
					const raw = this.rawIdentity(state, element)
					return { collection: state.id, row: this.canonical(state.id, raw), raw, element }
				}
			}
			child = node
		}
		return undefined
	}

	rawIdentity(collection: Collection, row: Element): string
	{
		const identity = this.#rows.get(row)
		if (identity?.collection === collection.id) return identity.id

		const key   = this.businessKey(collection, row)
		let   id    = key ? `key:${key}` : newId()
		const owner = this.#byId.get(collection.id)?.rows.get(id)?.deref()

		if (owner && (owner !== row) && collection.contains(owner) && (this.#rows.get(owner)?.id === id)) {
			id = newId()
		}

		this.adopt(collection, row, id, this.client)
		return id
	}

	rebind(collection: string, aliases: ReadonlyMap<string, string>, historical: ReadonlySet<string>): boolean
	{
		const state = this.#byId.get(collection)
		if (!state) return false
		if (aliasesEqual(state.aliases, aliases)) return true
		for (const target of aliases.values()) {
			if (aliases.has(target)) return false
		}

		const baseline = new Set(state.initial)
		const mounted  = new Map<string, { element: Element; raw: string }>()
		const redundant: Element[] = []

		for (const element of state.items()) {
			const raw       = this.rawIdentity(state, element)
			const preferred = aliases.get(raw) ?? raw
			const current   = mounted.get(preferred)
			if (current) {
				const temporary        = historical.has(raw) && !baseline.has(raw)
				const currentTemporary = historical.has(current.raw) && !baseline.has(current.raw)
				if (!temporary && !currentTemporary) return false

				const currentWins = !currentTemporary || (temporary && (current.raw < raw))
				if (currentWins) {
					redundant.push(element)
					continue
				}
				redundant.push(current.element)
			}
			mounted.set(preferred, { element, raw })
		}

		state.aliases = new Map(aliases)
		state.rows    = new Map([...mounted].map(([id, { element }]) => [id, new WeakRef(element)]))
		this.#revision ++
		for (const element of redundant) element.remove()
		return true
	}

	refresh(): void
	{
		this.#refresh(false)
	}

	get revision(): number
	{
		return this.#revision
	}

	states(): readonly Collection[]
	{
		return [...this.#byId.values()]
	}

	structureChanged(): void
	{
		this.#revision ++
	}

	#refresh(initial: boolean): void
	{
		const elements = new Map<Element, CollectionOptions>()
		const options  = this.options.length ? this.options : autoCollections

		for (const option of options) {
			for (const element of this.form.querySelectorAll(option.selector)) {
				if (
					((option !== automaticOption) || this.#byElement.has(element) || automaticCollection(element))
					&& !elements.has(element)
				) {
					elements.set(element, option)
				}
			}
		}

		for (const [element, state] of this.#byElement) {
			if (!elements.has(element)) {
				this.#byElement.delete(element)
				this.#byId.delete(state.id)
				this.#revision ++
			}
		}

		const identifiers = new Map<string, number>()
		if (elements.size !== this.#byElement.size) {
			for (const { id } of this.form.querySelectorAll('[id]')) {
				identifiers.set(id, (identifiers.get(id) ?? 0) + 1)
			}
		}

		for (const [element, option] of elements) {
			if (this.#byElement.has(element)) continue

			const selector = option.items ?? (':scope > ' + (itemTags.get(element.localName) ?? '*'))
			const direct   = selector.match(/^:scope\s*>\s*([a-z][a-z0-9-]*|\*)$/)?.[1]
			const items    = direct
				? () => [...element.children].filter(child => isDirectItem(child, direct))
				: () => [...element.querySelectorAll(selector)]
			const base     = collectionPath(element, this.form, identifiers)
			let   id       = base

			for (let suffix = 1; this.#byId.has(id); suffix ++) {
				id = base + '#' + suffix
			}

			const baseline: string[] = []
			const state: CollectionState = {
				direct, id, element, items, initial: baseline, options: option,
				aliases: new Map(), creators: new Map(), rows: new Map(),
				affected: records => records.some(record => {
					if (direct) return (record.type === 'childList') && (record.target === element)
					return element.contains(record.target)
				}),
				contains: row => direct
					? (row.parentElement === element) && isDirectItem(row, direct)
					: items().includes(row)
			}
			if (initial) {
				items().forEach((row, index) => {
					const key   = this.businessKey(state, row)
					const keyed = key ? `key:${key}` : undefined
					const rowId = (keyed && !state.rows.has(keyed)) ? keyed : `initial:${index}`
					this.#rows.set(row, { collection: id, id: rowId })
					state.rows.set(rowId, new WeakRef(row))
					baseline.push(rowId)
				})
			}
			this.#byElement.set(element, state)
			this.#byId.set(id, state)
			this.#revision ++
		}
	}

}
