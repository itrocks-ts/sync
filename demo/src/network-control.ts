import { DEFAULT_PATH }         from '../../dist/shared/protocol.js'
import type { RuntimeSnapshot } from './runtime-state.js'
import { socketURL }            from './runtime.js'
import { watchRuntime }         from './runtime.js'
import type { NetworkOutages }  from './traffic.js'

export function networkControl(room: string, dashboard: string)
{
	let desired = ''
	let retry: number | undefined
	let runtime: RuntimeSnapshot | undefined
	let sent = ''
	let socket: WebSocket | undefined
	let stopWatching: (() => void) | undefined

	function close()
	{
		clearTimeout(retry)
		const previous = socket
		socket = undefined
		sent = ''
		previous?.close()
	}

	function update()
	{
		if (!desired || !runtime || runtime.unavailable || (runtime.managed && !runtime.reference)) {
			close()
			return
		}

		const url = socketURL(DEFAULT_PATH, runtime)
		url.searchParams.set('dashboard', dashboard)
		url.searchParams.set('room', room)
		url.searchParams.set('network', '1')
		if (socket?.url !== url.href) {
			close()
			const connection = new WebSocket(url)
			socket = connection
			connection.addEventListener('open', () => {
				if (socket === connection) update()
			})
			connection.addEventListener('close', () => {
				if (socket !== connection) return

				socket = undefined
				retry = window.setTimeout(update, 500)
			})
		}
		if ((socket?.readyState === WebSocket.OPEN) && (desired !== sent)) {
			socket.send(desired)
			sent = desired
		}
	}

	return (state: NetworkOutages) => {
		const payload = JSON.stringify(state)
		const next    = (state.server || state.clients.length) ? payload : ''
		if (next === desired) return

		desired = next
		if (!desired) {
			if (socket?.readyState === WebSocket.OPEN) {
				socket.send(payload)
			}
			stopWatching?.()
			stopWatching = undefined
			runtime = undefined
			close()
		}
		else if (!stopWatching) {
			stopWatching = watchRuntime(snapshot => {
				runtime = snapshot
				update()
			})
		}
		else {
			update()
		}
	}
}
