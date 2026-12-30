import { DEFAULT_PATH }       from '../shared/protocol.js'
import { PERSONAL }           from '../shared/protocol.js'
import type { ServerMessage } from '../shared/protocol.js'
import type { User }          from '../shared/protocol.js'
import { Clock }              from './clock.js'
import { autoCollections }    from './collections.js'
import { FormSession }        from './form-session.js'
import { newId }              from './identity.js'
import type { SyncOptions }   from './index.js'
import type { Plugin }        from './plugin.js'
import { Transport }          from './transport.js'

export function connect(options: SyncOptions)
{
	let connection: string | undefined
	let personal    = false
	let user:       User | undefined

	const client    = newId()
	const clock     = new Clock()
	const debounce  = options.debounce ?? 0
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
			const expected = options.account ?? user?.id
			if (expected && (expected !== message.user.id)) {
				transport.close()
				return
			}
			connection = message.client
			personal   = !!message.personalFields
			user       = message.user

			const correction = clock.seal()
			for (const [key, session] of sessions) {
				if (!personal && key.startsWith(PERSONAL)) continue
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

	function attach(form: HTMLFormElement, key: string, plugins: readonly Plugin[])
	{
		let session = sessions.get(key)
		if (!session) {
			session = new FormSession(key, {
				client,
				clock,
				collections: options.collections ?? autoCollections,
				debounce,
				ignore:      options.ignore,
				inputPairs:  options.inputPairs,
				plugins,
				probe:       done => transport.probe(done),
				retired:     () => sessions.delete(key),
				send:        message => transport.send(message),
				user:        () => user
			})
			sessions.set(key, session)
		}
		// An old server would treat a personal session as a public room.
		session.attach(form, (personal || !key.startsWith(PERSONAL)) ? connection : undefined)
		transport.connect()
	}

	return {
		attach,
		destroy()
		{
			for (const session of sessions.values()) {
				session.dispose()
			}
			sessions.clear()
			transport.close()
		},
		detach: (key: string) => sessions.get(key)?.detach(),
		start:  () => transport.connect()
	}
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
