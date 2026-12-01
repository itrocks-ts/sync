import type { FieldAddress } from '../../field-address.js'
import { fieldUpdate }       from '../../field-address.js'
import { valuesEqual }       from '../../field-address.js'
import { fieldSurface }      from '../../field-surface.js'
import type { Control }      from '../../field-value.js'
import type { FieldValue }   from '../../field-value.js'
import { readValue }         from '../../field-value.js'
import { changesFieldStructure } from '../../observation.js'
import type { Plugin }       from '../../plugin.js'
import { Authors }           from './author.js'
import { FieldWrites }       from './writes.js'
import type { Write }        from './writes.js'

export function fields(options: { authors?: boolean | 'others' } = {}): Plugin
{
	return {
		name: 'fields',
		init(context) {
			const { addresses, collections, form } = context
			const controller = new AbortController()
			const authors    = options.authors === false ? undefined : new Authors()
			const applied    = new WeakMap<Control, Write>()
			const original   = new WeakMap<Control, FieldValue>()
			const observed   = new Map<string, FieldValue>()
			const writes     = new FieldWrites(address => addresses.key(address))
			const document   = form.ownerDocument
			let   targetsChanged = true
			let   revision       = collections.revision
			let   self           = context.user()

			function valueOf(address: FieldAddress, control: Control): FieldValue
			{
				if ((control instanceof HTMLInputElement) && (control.type === 'radio')) {
					return addresses.controls(address).map(readValue).find(value => value !== null) ?? null
				}
				return addresses.read(control)
			}

			function observe(control: Control, change: boolean): void
			{
				const address = addresses.address(control)
				if (!address) return
				const key   = addresses.key(address)
				const value = valueOf(address, control)
				if (!original.has(control)) {
					original.set(control, addresses.read(control))
				}
				if (observed.has(key) && (!change || valuesEqual(observed.get(key), value))) return
				observed.set(key, value)
				if (!change) return

				const update      = { address, value }
				const transaction = context.publish('field', update, key)
				const write       = writes.add(update, transaction)
				for (const target of addresses.controls(address)) {
					if (writes.winner(key) === write && (write.transaction === transaction)) {
						applied.set(target, write)
					}
					else {
						applied.delete(target)
					}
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
					}
					observe(control, false)
				}
				for (const key of observed.keys()) {
					if (!available.has(key)) {
						observed.delete(key)
					}
				}
				authors?.prune(element => applied.has(element) && addresses.owns(element))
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
					authors?.prune(() => false)
					authors?.render()
				},
				flush() {
					const user     = context.user()
					const rebound  = revision !== collections.revision
					const refresh  = targetsChanged || rebound
					const changed  = writes.refresh(collections.revision, refresh || (self !== user))
					targetsChanged = false
					revision       = collections.revision
					self           = user
					if (!changed.length && !refresh) return
					context.mute(() => {
						if (refresh) {
							refreshControls(rebound)
						}
						for (const key of changed) {
							const write = writes.winner(key)
							if (!write) continue

							const local  = write.transaction.client === context.client
							const author = write.transaction.user ?? (local ? user : undefined)
							const show   = (options.authors !== 'others') || (!local && (author?.id !== user?.id))
							for (const control of addresses.controls(write.address)) {
								if (applied.get(control) !== write) {
									addresses.write(control, write.value)
									applied.set(control, write)
									observed.set(key, write.value)
								}
								if (write.initial) {
									authors?.clear(control)
								}
								else if (authors) {
									const target = fieldSurface(control, form, collections.locate(control)?.element)
									authors.set(control, target, write.transaction, show ? author : undefined)
								}
							}
						}
						authors?.render()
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
