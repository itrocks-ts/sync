import { PERSONAL }               from '../shared/protocol.js'
import { columnOrder }            from './plugins/column-order/index.js'
import { cursor }                 from './plugins/cursor/index.js'
import { fields }                 from './plugins/fields/index.js'
import { focus }                  from './plugins/focus/index.js'
import { hilight }                from './plugins/hilight/index.js'
import { naming }                 from './plugins/naming/index.js'
import { presence }               from './plugins/presence/index.js'
import { range }                  from './plugins/range/index.js'
import { reconciliation }         from './plugins/reconciliation/index.js'
import { rowOrder }               from './plugins/row-order/index.js'
import { rows }                   from './plugins/rows/index.js'
import { autoCollections }        from './collections.js'
import type { CollectionOptions } from './collections.js'
import { connect }                from './connect.js'
import { discoverForms }          from './discovery.js'
import type { InputPairOptions }  from './field-address.js'
import type { Plugin }            from './plugin.js'
import type { ConnectionStatus }  from './transport.js'

export type { CursorPosition, CursorRange, Participant, RangeSelection, User } from '../shared/protocol.js'
export type { FocusOptions }                                                   from './plugins/focus/index.js'
export type { FindNamingIndex, NamingIndex }                                   from './plugins/naming/index.js'
export type { PresenceOptions }                                                from './plugins/presence/index.js'
export type { MatchRows, RowAssociation, RowSnapshot }                         from './plugins/reconciliation/index.js'
export type { CollectionOptions, RowCreation }                                 from './collections.js'
export type { InputPairOptions }                                               from './field-address.js'
export type { FieldValue }                                                     from './field-value.js'
export type { Model, ModelFields }                                             from './model.js'
export { syncModel }                                                           from './model.js'
export type { FieldChange, Lifecycle, Plugin, PluginContext }                  from './plugin.js'
export type { ConnectionStatus }                                               from './transport.js'
export { columnOrder, cursor, fields, focus, hilight, naming, presence, range, reconciliation, rowOrder, rows }

export interface SyncOptions
{
	account?     : string
	collections? : readonly CollectionOptions[]
	debounce?    : number
	endpoint?    : string | URL
	ignore?      : string
	inputPairs?  : string | InputPairOptions
	onStatus?    : (status: ConnectionStatus) => void
	plugins?     : readonly Plugin[]
	selector?    : string
	server?      : string | URL
	session?     : (form: HTMLFormElement) => string
}

export function sync(options: SyncOptions = {}): { destroy(): void }
{
	const client   = connect(options)
	const plugins  = orderedPlugins(options.plugins ?? defaultPlugins())
	const personal = plugins.filter(plugin => plugin.name === 'fields')
	const stop     = discoverForms(options.selector ?? 'form', (form, key) => {
		client.attach(form, key, key.startsWith(PERSONAL) ? personal : plugins)
	}, client.detach, options.session, !!personal.length)
	if (!options.session) {
		client.start()
	}

	return {
		destroy()
		{
			stop()
			client.destroy()
		}
	}
}

sync.autoCollections = autoCollections

// Let range initialise the shared selection tracker when both text plugins are enabled.
const pluginOrder = [
	'reconciliation', 'rows', 'row-order', 'column-order', 'naming', 'fields', 'focus', 'hilight', 'range', 'cursor'
]

export function defaultPlugins(): Plugin[]
{
	return [reconciliation(), rows(), rowOrder(), columnOrder(), naming(), fields(), focus(), hilight()]
}

function orderedPlugins(plugins: readonly Plugin[]): Plugin[]
{
	const rank = (name: string) => {
		const index = pluginOrder.indexOf(name)
		return (index < 0) ? pluginOrder.length : index
	}
	const unique = new Map(plugins.map(plugin => [plugin.name, plugin]))
	return [...unique.values()].sort((first, second) => rank(first.name) - rank(second.name))
}
