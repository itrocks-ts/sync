import { addressKey }        from '../shared/field-update.js'
import type { FieldAddress } from '../shared/field-update.js'
import { columnIdentity }    from './collections/table-columns.js'
import type { Collections } from './collections.js'
import type { Control }     from './field-value.js'
import type { FieldValue }  from './field-value.js'
import { controlSelector }  from './field-value.js'
import { isControl }        from './field-value.js'
import { readValue }        from './field-value.js'
import { writeValue }       from './field-value.js'
import { domPath }          from './identity.js'

export { addressKey, fieldUpdate, parseAddress } from '../shared/field-update.js'
export type { FieldAddress, FieldUpdate } from '../shared/field-update.js'

export interface InputPairOptions
{
	selector: string
	applied?: (input: HTMLInputElement) => void
}

export function controlsIn(scope: Element): Control[]
{
	return Array.from(scope.querySelectorAll(controlSelector)).filter(isControl)
}

export function targetControl(target: EventTarget | null): Control | undefined
{
	const node = (target instanceof Element) ? target.closest(controlSelector) : null
	if (node && isControl(node)) return node
}

export function valuesEqual(first: FieldValue | undefined, second: FieldValue): boolean
{
	return (first === second) || (
		Array.isArray(first) && Array.isArray(second)
		&& (first.length === second.length) && first.every((value, index) => value === second[index])
	)
}

export class FieldAddresses
{

	private flat?: {
		addresses : WeakMap<Control, string>
		controls  : Map<string, Control[]>
		elements  : number
		revision  : number
	}
	private pairSelector?: string
	private pairApplied?: InputPairOptions['applied']

	constructor(
		private form:        HTMLFormElement,
		private collections: Collections,
		private ignore?:     string,
		inputPairs?:         string | InputPairOptions,
		private personal = false
	) {
		this.pairSelector = (typeof inputPairs === 'string') ? inputPairs : inputPairs?.selector
		this.pairApplied  = (typeof inputPairs === 'object') ? inputPairs.applied : undefined
	}

	address(control: Control): FieldAddress | undefined
	{
		if (!this.owns(control)) return
		const location = this.collections.locate(control)
		if (location) {
			const key  = this.collections.get(location.collection)?.options.key
			const node = key ? location.element.querySelector(key) : null
			if (node === control) return
			return {
				collection : location.collection,
				row        : location.raw,
				field      : this.relative(control, location.element, node)
			}
		}
		const fields = this.standalone()
		let field = fields.addresses.get(control)
		if (!field) {
			this.invalidate()
			field = this.standalone().addresses.get(control)
		}
		return field ? { field } : undefined
	}

	controls(address: FieldAddress): Control[]
	{
		const row = (address.collection && address.row)
			? this.collections.findRow(address.collection, address.row)
			: undefined
		if (address.collection) {
			return row ? controlsIn(row).filter(control => {
				const candidate = this.address(control)
				return (candidate?.field === address.field) && (candidate.collection === address.collection)
			}) : []
		}
		const controls = this.standalone().controls.get(address.field) ?? []
		if (controls.some(control => !this.owns(control))) {
			this.invalidate()
			return this.standalone().controls.get(address.field) ?? []
		}
		return controls
	}

	control(target: EventTarget | null): Control | undefined
	{
		if ((target instanceof HTMLInputElement) && (target.type === 'hidden') && this.pairSelector) {
			return [target.previousElementSibling, target.nextElementSibling].find(
				(control): control is HTMLInputElement => (control instanceof HTMLInputElement)
					&& (this.partner(control) === target) && this.owns(control)
			)
		}
		return targetControl(target)
	}

	read(control: Control): FieldValue
	{
		if (control instanceof HTMLInputElement) {
			const partner = this.partner(control)
			if (partner) return [control.value, partner.value]
		}
		return readValue(control)
	}

	write(control: Control, value: FieldValue): void
	{
		const partner = this.partner(control)
		if (!partner) {
			writeValue(control, value)
		}
		else if ((control instanceof HTMLInputElement) && Array.isArray(value) && (value.length === 2)) {
			if (partner.value !== value[1]) {
				partner.value = value[1]
			}
			writeValue(control, value[0])
			this.pairApplied?.(control)
		}
	}

	formControls(): Control[]
	{
		const controls = controlsIn(this.form)
		return controls.concat(Array.from(this.form.elements).filter(isControl).filter(node => !this.form.contains(node)))
			.filter(control => this.owns(control))
	}

	invalidate(): void
	{
		this.flat = undefined
	}

	key(address: FieldAddress): string
	{
		const { collection, row } = address
		return addressKey((collection && row)
			? { ...address, row: this.collections.canonical(collection, row) }
			: address)
	}

	owns(control: Control): boolean
	{
		if (!this.belongs(control)) return false
		const personal = '[data-sync-personal]'
		const marked   = control.closest(personal) || this.form.closest(personal)
			|| this.partner(control)?.closest(personal)
		return !!marked === this.personal
	}

	private belongs(control: Control): boolean
	{
		if (this.ignore && control.matches(this.ignore)) return false
		if ('form' in control) return control.form === this.form
		return control.closest('form') === this.form
	}

	snapshot(row: Element): Record<string, FieldValue>
	{
		const result: Record<string, FieldValue> = Object.create(null)
		for (const control of controlsIn(row)) {
			const address = this.address(control)
			if (!address || (this.collections.locate(control)?.element !== row)) continue

			const value = this.read(control)
			if (!(address.field in result) || (value !== null)) {
				result[address.field] = value
			}
		}
		return result
	}

	private relative(control: Control, row: Element, key: Element | null): string
	{
		const first = (control instanceof HTMLInputElement) && (control.type === 'radio') && control.name
			? controlsIn(row).find(other => sameRadioGroup(control, other)) ?? control
			: control
		const name   = this.name(first)
		const prefix = key?.getAttribute('name')?.match(/^(.+?)(?:\.id|\[id\])$/)?.[1]
		if (prefix && name && (name.startsWith(prefix + '.') || name.startsWith(prefix + '['))) {
			return 'name:' + name.slice(prefix.length)
		}
		const col   = columnIdentity(first)
		const cell  = first.closest('td,th')
		return (col && cell && row.contains(cell))
			? JSON.stringify([col, domPath(first, cell)])
			: domPath(first, row)
	}

	private name(control: Control): string
	{
		return control.getAttribute('name') || this.partner(control)?.name || ''
	}

	private partner(control: Control): HTMLInputElement | undefined
	{
		if (!this.pairInput(control)) return

		const candidates = [control.previousElementSibling, control.nextElementSibling].filter(
			(candidate): candidate is HTMLInputElement => (candidate instanceof HTMLInputElement)
				&& (candidate.type === 'hidden') && !!candidate.name && this.belongs(candidate)
		)
		if (candidates.length !== 1) return
		const partner = candidates[0]
		const other   = (partner.previousElementSibling === control)
			? partner.nextElementSibling
			: partner.previousElementSibling
		if (!this.pairInput(other) || !this.belongs(other)) return partner
	}

	private pairInput(element: Element | null): element is HTMLInputElement
	{
		return !!this.pairSelector && (element instanceof HTMLInputElement)
			&& ((element.type === 'text') || (element.type === 'search')) && element.matches(this.pairSelector)
	}

	private standalone(): NonNullable<FieldAddresses['flat']>
	{
		const elements = this.form.elements.length
		const revision = this.collections.revision
		if (this.flat && (this.flat.elements === elements) && (this.flat.revision === revision)) return this.flat

		const addresses = new WeakMap<Control, string>()
		const controls  = new Map<string, Control[]>()
		const counts    = new Map<string, number>()

		for (const control of this.formControls()) {
			if (this.collections.locate(control)) continue
			const name  = this.name(control)
			const radio = (control instanceof HTMLInputElement) && (control.type === 'radio') && name
			const base  = radio ? 'radio:' + name : standaloneKey(control, name, this.form)
			const count = counts.get(base) ?? 0
			const key   = (!count || radio) ? base : JSON.stringify([base, count])

			addresses.set(control, key)
			const group = controls.get(key) ?? []
			group.push(control)
			controls.set(key, group)
			counts.set(base, count + 1)
		}
		return this.flat = { addresses, controls, elements, revision }
	}

}

function sameRadioGroup(first: HTMLInputElement, second: Element): boolean
{
	return (second instanceof HTMLInputElement) && (second.type === 'radio') && (first.name === second.name)
}

function standaloneKey(control: Control, name: string, form: HTMLFormElement): string
{
	if (control.id) {
		return 'id:' + control.id
	}
	if ((control instanceof HTMLInputElement) && (control.type === 'checkbox') && name) {
		return JSON.stringify(['checkbox', name, control.value])
	}
	if (name) {
		return 'name:' + name
	}
	return domPath(control, form)
}
