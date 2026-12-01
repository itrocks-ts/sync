import { DEFAULT_PATH }        from '../shared/protocol.js'
import type { ServerMessage }   from '../shared/protocol.js'
import type { User }            from '../shared/protocol.js'
import { Clock }                from './clock.js'
import { autoCollections }       from './collections.js'
import type { CollectionOptions } from './collections.js'
import { discoverForms }        from './discovery.js'
import type { InputPairOptions } from './field-address.js'
import { FormSession }          from './form-session.js'
import { newId }                from './identity.js'
import type { Plugin }          from './plugin.js'
import { columnOrder }          from './plugins/column-order/index.js'
import { cursor }               from './plugins/cursor/index.js'
import { fields }               from './plugins/fields/index.js'
import { focus }                from './plugins/focus/index.js'
import { hilight }              from './plugins/hilight/index.js'
import { naming }               from './plugins/naming/index.js'
import { presence }             from './plugins/presence/index.js'
import { range }                from './plugins/range/index.js'
import { reconciliation }       from './plugins/reconciliation/index.js'
import { rowOrder }             from './plugins/row-order/index.js'
import { rows }                 from './plugins/rows/index.js'
import type { ConnectionStatus } from './transport.js'
import { Transport }            from './transport.js'

export type { CollectionOptions, RowCreation }           from './collections.js'
export type { FieldValue }                  from './field-value.js'
export type { InputPairOptions }            from './field-address.js'
export type { FieldChange, Lifecycle, Plugin, PluginContext } from './plugin.js'
export type { FocusOptions }                 from './plugins/focus/index.js'
export type { FindNamingIndex, NamingIndex } from './plugins/naming/index.js'
export type { PresenceOptions }              from './plugins/presence/index.js'
export type { MatchRows, RowAssociation, RowSnapshot } from './plugins/reconciliation/index.js'
export type { ConnectionStatus }            from './transport.js'
export type { CursorPosition, CursorRange, Participant, RangeSelection, User } from '../shared/protocol.js'
export { columnOrder, cursor, fields, focus, hilight, naming, presence, range, reconciliation, rowOrder, rows }

export interface SyncOptions
{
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
	let   connection: string | undefined
	let   user: User | undefined
	const clock     = new Clock()
	const client    = newId()
	const debounce  = options.debounce ?? 0
	const plugins   = orderedPlugins(options.plugins ?? defaultPlugins())
	const sessions  = new Map<string, FormSession>()
	const transport = new Transport(webSocketURL(options.endpoint ?? options.server), clock, receive, status => {
		if (status === 'disconnected') {
			connection = undefined
			for (const session of sessions.values()) {
				session.disconnect()
			}
		}
		options.onStatus?.(status)
	})

	if (!Number.isFinite(debounce) || (debounce < 0)) {
		throw new RangeError('Sync debounce must be a non-negative number')
	}

	function receive(message: ServerMessage): void
	{
		if (message.type === 'hello') {
			connection = message.client
			user       = message.user
			const correction = clock.seal()
			for (const session of sessions.values()) {
				if (correction) {
					session.correct(correction)
				}
				session.join(connection)
			}
		}
		else if ('session' in message) {
			sessions.get(message.session)?.receive(message)
		}
	}

	const stop = discoverForms(options.selector ?? 'form', (form, key) => {
		let session = sessions.get(key)
		if (!session) {
			session = new FormSession(key, {
				client, clock, debounce, ignore: options.ignore, inputPairs: options.inputPairs, plugins,
				collections : options.collections ?? autoCollections,
				retired     : () => sessions.delete(key),
				send        : message => transport.send(message),
				user        : () => user
			})
			sessions.set(key, session)
		}
		session.attach(form, connection)
		transport.connect()
	}, key => sessions.get(key)?.detach(), options.session)
	if (!options.session) {
		transport.connect()
	}

	return {
		destroy() {
			stop()
			for (const session of sessions.values()) {
				session.dispose()
			}
			sessions.clear()
			transport.close()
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

function webSocketURL(endpoint: string | URL | undefined): string
{
	const url = new URL(endpoint ?? DEFAULT_PATH, window.location.href)
	if (url.protocol === 'http:') {
		url.protocol = 'ws:'
	}
	if (url.protocol === 'https:') {
		url.protocol = 'wss:'
	}
	if ((url.protocol !== 'ws:') && (url.protocol !== 'wss:')) {
		throw new TypeError('Sync needs a ws: or wss: endpoint')
	}
	return url.href
}
