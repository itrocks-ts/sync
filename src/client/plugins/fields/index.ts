import type { FieldAddress } from '../../field-address.js'
import { fieldUpdate }       from '../../field-address.js'
import { valuesEqual }       from '../../field-address.js'
import type { Control }      from '../../field-value.js'
import type { FieldValue }   from '../../field-value.js'
import { readValue }         from '../../field-value.js'
import { changesFieldStructure } from '../../observation.js'
import type { Plugin }       from '../../plugin.js'
import { FieldWrites }       from './writes.js'
import type { Write }        from './writes.js'

export function fields(): Plugin
{
	return {
		name: 'fields',
		init(context) {
			const { addresses, collections, fieldChanged, form } = context
			const controller = new AbortController()
			const applied    = new WeakMap<Control, Write>()
			const original   = new WeakMap<Control, FieldValue>()
			const observed   = new Map<string, FieldValue>()
			const writes     = new FieldWrites(address => addresses.key(address))
			const document   = form.ownerDocument
			let   targetsChanged = true
			let   revision       = collections.revision

			function valueOf(address: FieldAddress, control: Control): FieldValue
			{
				if ((control instanceof HTMLInputElement) && (control.type === 'radio')) {
					return addresses.controls(address).map(readValue).find(value => value !== null) ?? null
				}
				return addresses.read(control)
			}

			function observe(control: Control, modified: boolean): void
			{
				const address = addresses.address(control)
				if (!address) return
				const key   = addresses.key(address)
				const value = valueOf(address, control)
				if (!original.has(control)) {
					original.set(control, addresses.read(control))
				}
				const previous = observed.get(key)
				if ((previous !== undefined) && (!modified || valuesEqual(previous, value))) return
				observed.set(key, value)
				if (!modified) return

				const update      = { address, value }
				const transaction = context.publish('field', update, key)
				const write       = writes.add(update, transaction)
				const change      = {
					initial: false,
					previous: (previous === undefined) ? value : previous,
					transaction,
					value
				}
				for (const target of addresses.controls(address)) {
					if (writes.winner(key) === write && (write.transaction === transaction)) {
						applied.set(target, write)
					}
					else {
						applied.delete(target)
					}
					fieldChanged?.(target, change)
				}
				context.changed()
			}

			function input(event: Event): void
			{
				if (context.muted()) return
				const control = addresses.control(event.target)
				if (control) {
					observe(control, true)
				}
			}

			function refreshControls(restore: boolean): void
			{
				const available = new Set<string>()
				for (const control of addresses.formControls()) {
					const address = addresses.address(control)
					if (!address) continue

					const key = addresses.key(address)
					available.add(key)
					if (restore && address.collection && applied.has(control) && !writes.winner(key)) {
						const value = original.get(control)
						if (value !== undefined) {
							addresses.write(control, value)
							observed.set(key, valueOf(address, control))
						}
						applied.delete(control)
						fieldChanged?.(control)
					}
					observe(control, false)
				}
				for (const key of observed.keys()) {
					if (!available.has(key)) {
						observed.delete(key)
					}
				}
			}

			document.addEventListener('input', input, { signal: controller.signal })
			document.addEventListener('change', input, { signal: controller.signal })
			form.addEventListener('reset', event => setTimeout(() => {
				if (controller.signal.aborted || event.defaultPrevented) return
				for (const control of addresses.formControls()) {
					observe(control, true)
				}
			}), { signal: controller.signal })
			refreshControls(false)

			return {
				destroy() {
					controller.abort()
				},
				flush() {
					const rebound  = revision !== collections.revision
					const refresh  = targetsChanged || rebound
					const changed  = writes.refresh(collections.revision, refresh)
					targetsChanged = false
					revision       = collections.revision
					if (!changed.length && !refresh) return
					context.mute(() => {
						if (refresh) {
							refreshControls(rebound)
						}
						for (const key of changed) {
							const write = writes.winner(key)
							if (!write) continue

							const controls = addresses.controls(write.address).filter(control => applied.get(control) !== write)
							if (!controls.length) continue

							const previous = fieldChanged && valueOf(write.address, controls[0])
							for (const control of controls) {
								addresses.write(control, write.value)
								applied.set(control, write)
							}
							observed.set(key, write.value)
							if (previous !== undefined) {
								const value  = valueOf(write.address, controls[0])
								const change = { initial: write.initial, previous, transaction: write.transaction, value }
								for (const control of controls) {
									fieldChanged?.(control, change)
								}
							}
						}
					})
				},
				observe(records) {
					targetsChanged ||= changesFieldStructure(records)
					for (const record of records) {
						const control = addresses.control((record.target instanceof Element)
							? record.target
							: record.target.parentElement)
						if (!control) continue

						const editable  = control.hasAttribute('contenteditable')
						const selection = control instanceof HTMLSelectElement
						const attribute = (record.type === 'attributes') && ['checked', 'value'].includes(
							record.attributeName ?? ''
						)
						if (editable || selection || attribute) {
							observe(control, true)
						}
					}
				},
				prepare(transaction) {
					if (transaction.type !== 'field') return
					const update = fieldUpdate(transaction.data)
					if (!update) return

					const key   = addresses.key(update.address)
					const write = writes.winner(key)
					if (write?.transaction !== transaction) return
					const control = addresses.controls(update.address)[0]
					if (control) {
						update.value = write.value = valueOf(update.address, control)
						observed.set(key, write.value)
					}
				},
				receive(transaction) {
					if (transaction.type === 'field') {
						const update = fieldUpdate(transaction.data)
						if (update) {
							writes.add(update, transaction)
						}
					}
					if (transaction.type !== 'add-row') return
					const { collection, row, values } = (transaction.data ?? {}) as {
						collection?: string, row?: string, values?: Record<string, FieldValue>
					}
					if (typeof collection !== 'string' || typeof row !== 'string' || !values) return
					for (const [field, value] of Object.entries(values)) {
						const update = fieldUpdate({ address: { collection, row, field }, value })
						if (update) {
							writes.add(update, transaction, true)
						}
					}
				}
			}
		}
	}
}
