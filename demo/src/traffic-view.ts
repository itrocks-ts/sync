import { element }                from './element.js'
import type { RuntimeSnapshot }   from './runtime-state.js'
import { runtimeURL }             from './runtime.js'
import { angleAt }                from './traffic-diagram.js'
import { appearRoute }            from './traffic-diagram.js'
import { createRoute }            from './traffic-diagram.js'
import { dismissRoute }           from './traffic-diagram.js'
import { moveRoutes }             from './traffic-diagram.js'
import { playPacket }             from './traffic-diagram.js'
import { renderTrafficLegend }    from './traffic-diagram.js'
import { setRouteNetwork }        from './traffic-diagram.js'
import type { TrafficRoute }      from './traffic-diagram.js'
import type { TrafficLog }        from './traffic-log.js'
import type { TrafficClient }     from './traffic.js'
import type { TrafficMessage }    from './traffic.js'
import type { TrafficStatistics } from './traffic.js'
import type { TrafficTopology }   from './traffic.js'

type WaitingPacket = (route?: TrafficRoute) => void

const volumeFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })

function countOrZero(value: number | undefined)
{
	return ((typeof value === 'number') && Number.isFinite(value)) ? value : 0
}

function formatVolume(bytes: number)
{
	const megabytes = bytes >= 1_000_000
	const size      = volumeFormat.format(bytes / (megabytes ? 1_000_000 : 1000))
	return ' / ' + size + (megabytes ? ' Mo' : ' Ko')
}

export class TrafficView
{

	private readonly clients       = document.querySelector<SVGGElement>('#traffic-clients')!
	private readonly count         = document.querySelector<SVGTextElement>('#traffic-count')!
	private readonly forwarded     = element('#changes-forwarded')
	private readonly graphics      = document.querySelector<SVGGElement>('#traffic-graphics')!
	private readonly incoming      = new Map<number, Promise<void>>()
	private readonly memory        = element('#transactions-stored')
	private readonly pending       = new Map<number, WaitingPacket[]>()
	private readonly resetButton   = element<HTMLButtonElement>('#traffic-reset')
	private readonly resetStatus   = element('#traffic-reset-status')
	private readonly routes        = new Map<number, TrafficRoute>()
	private readonly statistics    = element('#server-statistics')
	private readonly status        = element('#traffic-status')
	private readonly transmissions = element('#transmissions-total')
	private readonly volume        = element('#transmissions-volume')
	private arranging = false
	private diagram?: AbortController
	private nextRoute = 0
	private resetting = false
	private runtime?: RuntimeSnapshot
	private source?: EventSource
	private topology?: TrafficTopology

	constructor(
		private readonly details: HTMLDetailsElement,
		private readonly room: string | null,
		private readonly candidate: string | null,
		private readonly log: TrafficLog
	)
	{
		details.addEventListener('toggle', () => {
			this.clearDiagram()
			this.renderTopology()
		})
		this.resetButton.hidden = !room
		this.resetButton.addEventListener('click', () => void this.resetCounters())
		this.statistics.hidden = !room
		renderTrafficLegend(element('#traffic-key'))
	}

	setRuntime(runtime: RuntimeSnapshot)
	{
		this.runtime = runtime
		this.updateSource()
	}

	showDiagram()
	{
		this.graphics.removeAttribute('visibility')
		this.renderTopology()
	}

	private async arrange(signal: AbortSignal)
	{
		this.arranging = true
		let shown: TrafficTopology | undefined
		try {
			while (!signal.aborted && this.topology && (this.topology !== shown)) {
				const target = this.topology
				const clients = target.clients
				const departures = []
				for (const [id, route] of this.routes) {
					if (clients.some(client => client.id === id)) continue
					this.routes.delete(id)
					departures.push(dismissRoute(route))
				}
				if (departures.length) {
					await Promise.all(departures)
				}
				if (signal.aborted || !this.topology) return
				if (this.topology !== target) continue

				shown = target
				const movements = clients.flatMap(({ id }, index, list) => {
					const route = this.routes.get(id)
					return route ? [{ route, to: angleAt(index, list.length) }] : []
				})
				const movement = moveRoutes(movements, signal)
				if (movement) {
					await movement
				}
				if (signal.aborted || !this.topology) return

				const latest = this.topology.clients
				if ((latest.length === clients.length) && latest.every(({ id }, index) => id === clients[index].id)) {
					this.showClients(latest, true)
				}
			}
		}
		finally {
			if (!signal.aborted) {
				this.arranging = false
			}
		}
	}

	private clearDiagram()
	{
		this.diagram?.abort()
		this.diagram = undefined
		this.arranging = false
		this.clients.replaceChildren()
		this.count.textContent = ''
		this.incoming.clear()
		this.routes.clear()
		for (const id of this.pending.keys()) {
			this.flushPackets(id)
		}
	}

	private clearStream()
	{
		this.topology = undefined
		this.renderStatistics()
		this.clearDiagram()
	}

	private flushPackets(id: number, route?: TrafficRoute)
	{
		const messages = this.pending.get(id)
		if (!messages) return

		this.pending.delete(id)
		for (const message of messages) {
			message(route)
		}
	}

	private play(message: TrafficMessage)
	{
		const signal = this.diagram?.signal
		if (!signal) return

		const { direction, incoming } = message
		if ((direction === 'incoming') && (incoming !== undefined)) {
			const finished = this.playOrQueue(message, signal)
			this.incoming.set(incoming, finished)
			void finished.then(() => {
				if (this.incoming.get(incoming) === finished) {
					this.incoming.delete(incoming)
				}
			})
			return
		}

		const waiting = (incoming === undefined) ? undefined : this.incoming.get(incoming)
		if (waiting) {
			void waiting.then(() => this.playOrQueue(message, signal))
		}
		else {
			void this.playOrQueue(message, signal)
		}
	}

	private playOrQueue(message: TrafficMessage, signal: AbortSignal): Promise<void>
	{
		if (signal.aborted) return Promise.resolve()

		const route = this.routes.get(message.client)
		if (route) return playPacket(route, message)
		if (!this.topology?.clients.some(client => client.id === message.client)) return Promise.resolve()

		return new Promise(resolve => {
			const messages = this.pending.get(message.client) ?? []
			messages.push(arrived => {
				resolve((arrived && !signal.aborted) ? playPacket(arrived, message) : undefined)
			})
			this.pending.set(message.client, messages)
		})
	}

	private renderStatistics(statistics?: TrafficStatistics)
	{
		for (const [output, value] of [
			[this.forwarded, statistics?.forwarded],
			[this.memory, statistics?.stored],
			[this.transmissions, statistics?.transmissions]
		] as const) {
			const text = countOrZero(value).toLocaleString('en')
			if (output.textContent !== text) {
				output.textContent = text
			}
		}
		const volume = formatVolume(countOrZero(statistics?.bytes))
		if (this.volume.textContent !== volume) {
			this.volume.textContent = volume
		}
	}

	private renderTopology()
	{
		const topology = this.topology
		if (!this.details.open || !topology || this.graphics.hasAttribute('visibility')) return

		const clients = topology.clients
		const hidden  = topology.count - clients.length
		const count   = hidden
			? 'Showing ' + clients.length + ' of ' + topology.count + ' connected clients'
			: ''
		if (this.count.textContent !== count) {
			this.count.textContent = count
		}
		if (this.status.textContent) {
			this.status.textContent = ''
		}
		if (!this.diagram) {
			this.diagram = new AbortController()
			this.showClients(clients, false)
			return
		}

		for (const client of clients) {
			const route = this.routes.get(client.id)
			if (route) {
				setRouteNetwork(route, client)
			}
		}

		for (const id of this.pending.keys()) {
			if (!clients.some(client => client.id === id)) {
				this.flushPackets(id)
			}
		}
		if (!this.arranging) {
			void this.arrange(this.diagram.signal)
		}
	}

	private async resetCounters()
	{
		const source = this.source
		if (!source || (source.readyState !== EventSource.OPEN) || this.resetting) return

		this.resetting = true
		this.resetStatus.textContent = ''
		this.updateResetButton()
		try {
			const url = new URL(source.url)
			url.searchParams.set('traffic', 'reset')
			const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(1800) })
			if (!response.ok) {
				throw new Error('Counter reset failed')
			}
		}
		catch {
			if (source === this.source) {
				this.resetStatus.textContent = 'Could not reset the counters.'
			}
		}
		finally {
			this.resetting = false
			this.updateResetButton()
		}
	}

	private showClients(clients: TrafficClient[], animate: boolean)
	{
		for (const [index, client] of clients.entries()) {
			if (this.routes.has(client.id)) continue
			const route = createRoute(client, angleAt(index, clients.length), ++ this.nextRoute)
			this.routes.set(client.id, route)
			this.clients.append(route.group)
			if (animate) {
				appearRoute(route)
			}
			this.flushPackets(client.id, route)
		}
	}

	private updateResetButton()
	{
		this.resetButton.disabled = this.resetting || (this.source?.readyState !== EventSource.OPEN)
	}

	private updateStatus(text: string)
	{
		this.status.textContent = text
		this.log.setStatus(text)
	}

	private updateSource()
	{
		const runtime = this.runtime
		if (
			!this.room || !runtime || runtime.unavailable
			|| (this.candidate && (this.candidate !== runtime.reference?.id))
		) {
			this.source?.close()
			this.source = undefined
			this.updateResetButton()
			this.clearStream()
			this.updateStatus(this.room ? 'Server traffic unavailable.' : 'Open the server from a demo room.')
			return
		}

		const url = runtimeURL('./server-status', runtime)
		url.searchParams.set('room', this.room)
		url.searchParams.set('traffic', '1')
		if (this.source?.url === url.href) return

		this.source?.close()
		this.clearStream()
		this.updateStatus('Connecting to server traffic…')
		const source = new EventSource(url)
		this.source = source
		this.updateResetButton()
		source.onopen = () => {
			this.log.setStatus('')
			this.updateResetButton()
		}
		source.addEventListener('topology', (event: MessageEvent<string>) => {
			this.topology = JSON.parse(event.data) as TrafficTopology
			this.renderTopology()
		})
		source.addEventListener('statistics', (event: MessageEvent<string>) => {
			this.renderStatistics(JSON.parse(event.data) as TrafficStatistics)
		})
		source.addEventListener('log', (event: MessageEvent<string>) => {
			this.log.append(event.data)
		})
		source.onmessage = event => {
			if (this.details.open) {
				this.play(JSON.parse(event.data) as TrafficMessage)
			}
		}
		source.onerror = () => {
			this.updateResetButton()
			this.clearStream()
			this.updateStatus('Reconnecting to server traffic…')
		}
	}

}
