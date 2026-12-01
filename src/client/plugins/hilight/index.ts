import type { Transaction }       from '../../../shared/protocol.js'
import { valuesEqual }            from '../../field-address.js'
import { fieldSurface }           from '../../field-surface.js'
import type { Control }           from '../../field-value.js'
import type { FieldValue }        from '../../field-value.js'
import { changesFieldStructure }  from '../../observation.js'
import type { Plugin }            from '../../plugin.js'
import { Authors }                from './author.js'

interface Edit
{
	reference   : FieldValue
	transaction : Transaction
}

export function hilight(): Plugin
{
	return {
		name: 'hilight',
		init(context) {
			const { addresses, collections, form } = context
			const authors  = new Authors()
			const dirty    = new Set<Control>()
			const edits    = new Map<Control, Edit>()
			let   refresh  = false
			let   revision = collections.revision
			let   self     = context.user()?.id

			return {
				destroy() {
					context.mute(() => authors.destroy())
				},
				fieldChanged(control, change) {
					dirty.add(control)
					if (!change || change.initial || (change.transaction.client === context.client)) {
						edits.delete(control)
						return
					}

					const { previous, transaction, value } = change
					const author    = transaction.user
					const edit      = edits.get(control)
					const reference = edit ? edit.reference : previous
					if ((author && (author.id === context.user()?.id)) || valuesEqual(reference, value)) {
						edits.delete(control)
					}
					else {
						edits.set(control, { reference, transaction })
					}
				},
				flush() {
					const user = context.user()?.id
					if (refresh || (revision !== collections.revision) || (self !== user)) {
						for (const control of edits.keys()) {
							dirty.add(control)
						}
					}
					refresh  = false
					revision = collections.revision
					self     = user
					if (!dirty.size) return

					for (const control of dirty) {
						const edit   = edits.get(control)
						const author = edit?.transaction.user
						if (!addresses.owns(control) || (author && (author.id === self))) {
							edits.delete(control)
							authors.clear(control)
						}
						else if (edit && author) {
							const target = fieldSurface(control, form, collections.locate(control)?.element)
							authors.set(control, target, edit.transaction, author)
						}
						else {
							authors.clear(control)
						}
					}
					dirty.clear()
					context.mute(() => authors.render())
				},
				observe(records) {
					refresh ||= changesFieldStructure(records)
				}
			}
		}
	}
}
