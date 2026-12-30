import { fieldUpdate }        from '../shared/field-update.js'
import type { FieldValue }    from '../shared/field-update.js'
import { PERSONAL }           from '../shared/protocol.js'
import { connect }            from './connect.js'
import type { SyncOptions }   from './index.js'
import type { Plugin }        from './plugin.js'
import type { PluginContext } from './plugin.js'

export type ModelFields = Record<string, FieldValue | undefined>
type Options            = Model & Pick<SyncOptions, 'account' | 'endpoint' | 'onStatus'>

export interface Model
{
	apply(values: ModelFields): void
	read(): ModelFields
}

function fieldNames(root: Element)
{
	const names = new Map<string, boolean>()
	for (const element of root.querySelectorAll<HTMLElement>('[name], [data-property], [data-sync-personal]')) {
		const alias = element.dataset.syncPersonal
		const name  = alias || element.dataset.property || element.getAttribute('name')
		if (!name) continue
		const personal = !!element.closest('[data-sync-personal]')
		for (const field of name.split(/\s+/)) {
			if (!names.get(field)) {
				names.set(field, personal)
			}
		}
	}
	return names
}

// A component can edit a typed model using several controls for a single value.
export function syncModel(root: Element, options: Options)
{
	const form = (root instanceof HTMLFormElement)
		? root
		: root.querySelector('form')
	if (!form) {
		throw new Error('A synchronised model needs a form')
	}

	let   current = ''
	let   local   = false
	const names   = fieldNames(root)
	const pending = new Set<boolean>()
	const target  = form
	const writers = new Map<boolean, PluginContext>()

	const client = connect({
		account:     options.account,
		collections: [],
		endpoint:    options.endpoint,
		onStatus(status)
		{
			if (status === 'connected') return
			for (const personal of writers.keys()) {
				pending.add(personal)
			}
			options.onStatus?.(status)
		}
	})

	function publish(personal: boolean, values: ModelFields, fallback?: true)
	{
		const writer = writers.get(personal)
		if (!writer) return
		for (const [field, value] of Object.entries(values)) {
			if ((value === undefined) || (names.get(field) !== personal)) continue
			writer.publish('field', { address: { field }, fallback, value }, field)
		}
	}

	function binding(personal: boolean): Plugin
	{
		return {
			name: 'model',
			init(context)
			{
				writers.set(personal, context)
				pending.add(personal)
				return {
					destroy()
					{
						writers.delete(personal)
						pending.delete(personal)
					},
					flush(source)
					{
						if (source !== 'remote') return
						const values: ModelFields = Object.create(null)
						for (const { data, type } of context.history()) {
							const update = (type === 'field') && fieldUpdate(data)
							if (update && (names.get(update.address.field) === personal)) {
								values[update.address.field] = update.value
							}
						}
						options.apply(values)
					},
					presence(participants, self)
					{
						if (!self || !pending.delete(personal)) return
						// A following device can finish loading the view before the initiating device.
						if (local && (personal || (participants.length === 1))) {
							const initial = { ...options.read() }
							for (const { data } of context.history()) {
								const update = fieldUpdate(data)
								if (update) {
									delete initial[update.address.field]
								}
							}
							// Another device may still be sending the edits it made alone.
							publish(personal, initial, (participants.length > 1) ? true : undefined)
						}
						if (!pending.size) {
							options.onStatus?.('connected')
						}
					}
				}
			}
		}
	}

	function join(session: string, initial = true)
	{
		if (current === session) return
		if (current) {
			client.detach(current)
			client.detach(PERSONAL + current)
		}
		current = session
		local   = initial
		if (!session) return
		options.onStatus?.('connecting')
		for (const personal of new Set(names.values())) {
			const key = personal
				? (PERSONAL + session)
				: session
			client.attach(target, key, [binding(personal)])
		}
	}

	return {
		destroy: client.destroy,
		join,
		update(values: ModelFields)
		{
			for (const personal of writers.keys()) {
				publish(personal, values)
			}
		}
	}
}
