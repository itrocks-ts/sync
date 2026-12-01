import type { TrafficClient }  from './traffic.js'
import { trafficColours }      from './traffic.js'
import type { TrafficMessage } from './traffic.js'
import { trafficIcons }        from './traffic.js'

type Movement = { route: TrafficRoute, to: number }

interface Frame
{
	halfHeight: number
	halfWidth: number
	rounding: number
	strokeWidth: number
}

interface Link
{
	icons: Map<string, number>
	lastPacket?: { author?: number, start: number }
	mask: SVGRectElement
	path: SVGPathElement
}

export interface TrafficRoute
{
	angle: number
	appearing: Animation[]
	clientCut: SVGPathElement
	exit: SVGRectElement
	group: SVGGElement
	incoming: Link
	links: SVGGElement
	node: SVGGElement
	outgoing: Link
	packets: SVGGElement
	serverCut: SVGPathElement
	track: SVGGElement
}

const centerX     = 280
const centerY     = 210
const clientFrame = { halfHeight: 24, halfWidth: 56, rounding: 9, strokeWidth: 1.6 }
const frameGap    = 8
const iconLimit   = 2
const lane        = 10
export const trafficLabels = {
	hello: 'Greeting',
	join: 'Join session',
	history: 'History',
	presence: 'Participants',
	focus: 'Field focus',
	cursor: 'Cursor position',
	range: 'Text selection',
	push: 'Send changes',
	transactions: 'Relay changes',
	ack: 'Acknowledgement',
	ping: 'Heartbeat ping',
	pong: 'Heartbeat reply',
	leave: 'Leave session',
	denied: 'Access denied'
} satisfies Record<keyof typeof trafficIcons, string>
const motion      = matchMedia('(prefers-reduced-motion: reduce)')
const radius      = 178
const serverRect  = document.querySelector<SVGRectElement>('.traffic-server > rect')!
const serverFrame = {
	halfHeight: serverRect.height.baseVal.value / 2,
	halfWidth: serverRect.width.baseVal.value / 2,
	rounding: serverRect.rx.baseVal.value,
	strokeWidth: 0
}
const svg  = 'http://www.w3.org/2000/svg'
const turn = 2 * Math.PI

export const trafficDuration = 500
// Leave space for an 18-unit icon even on the shortest arrows.
const trafficPacketDelay = 220

export function angleAt(index: number, count: number)
{
	const phase = (count % 2) ? 0 : (Math.PI / count)
	return -Math.PI / 2 - phase + index * turn / count
}

export function appearRoute(route: TrafficRoute)
{
	const half = trafficDuration / 2
	route.appearing.push(route.node.animate({ opacity: [0, 1] }, half))
	if (motion.matches) {
		route.appearing.push(route.links.animate({ opacity: [0, 1] }, trafficDuration))
	}
	else {
		route.appearing.push(slide(route.incoming.mask, 'var(--traffic-incoming-length)', '0px', { duration: half }))
		route.appearing.push(slide(route.outgoing.mask, 'calc(-1 * var(--traffic-outgoing-length))', '0px', {
			delay: half, duration: half, fill: 'backwards'
		}))
	}
}

export function createRoute(client: TrafficClient, angle: number, id: number): TrafficRoute
{
	const group   = graphic('g', { 'data-client': client.id })
	const track   = graphic('g', { class: 'traffic-track' })
	const links   = graphic('g')
	const packets = graphic('g')
	group.style.setProperty('--traffic-client-colour', client.colour)

	function clipped(layer: SVGGElement, name: string)
	{
		const key  = 'traffic-' + id + '-' + name
		const clip = graphic('clipPath', { id: key })
		const mask = graphic('rect', { y: -16, height: 32 })
		clip.append(mask)
		track.append(clip)
		layer.setAttribute('clip-path', 'url(#' + key + ')')
		return mask
	}

	function link(direction: TrafficMessage['direction'])
	{
		const layer = graphic('g')
		const mask  = clipped(layer, direction)
		const path  = graphic('path', {
			class: 'traffic-link ' + direction,
			'marker-end': 'url(#traffic-arrow-' + direction + ')'
		})
		layer.append(path)
		links.append(layer)
		return { icons: new Map<string, number>(), mask, path }
	}

	const exit     = clipped(links, 'exit')
	const incoming = link('incoming')
	const outgoing = link('outgoing')
	const clientCut = graphic('path', { class: 'traffic-cut-client', d: 'M-8 -11 8 11M8 -11 -8 11' })
	const serverCut = graphic('path', { class: 'traffic-cut-server', d: 'M-8 -11 8 11M8 -11 -8 11' })
	track.append(links, packets, clientCut, serverCut)

	const node  = graphic('g', { class: 'traffic-client' })
	const label = graphic('text', { 'dominant-baseline': 'central', 'text-anchor': 'middle' })
	const space = client.name.indexOf(' ')
	if (space === -1) {
		label.textContent = client.name
	}
	else {
		const givenName  = graphic('tspan', { x: 0, y: -9 })
		const familyName = graphic('tspan', { x: 0, y: 9 })
		givenName.textContent = client.name.slice(0, space + 1)
		familyName.textContent = client.name.slice(space + 1)
		label.append(givenName, familyName)
	}
	node.append(graphic('rect', {
		x: -clientFrame.halfWidth,
		y: -clientFrame.halfHeight,
		width: 2 * clientFrame.halfWidth,
		height: 2 * clientFrame.halfHeight,
		rx: clientFrame.rounding,
		'stroke-width': clientFrame.strokeWidth
	}), label)
	group.append(track, node)

	const route = {
		angle, appearing: [], clientCut, exit, group, incoming, links, node, outgoing, packets, serverCut, track
	}
	setRouteNetwork(route, client)
	positionRoute(route, angle)
	return route
}

export function dismissRoute(route: TrafficRoute)
{
	for (const animation of route.appearing) {
		if (animation.playState === 'running') {
			animation.pause()
		}
	}
	const opacity = getComputedStyle(route.node).opacity
	const options = { duration: trafficDuration, fill: 'forwards' } as const
	const fade    = route.node.animate({ opacity: [opacity, '0'] }, options)
	if (motion.matches) {
		route.links.animate({ opacity: [1, 0] }, options)
	}
	else {
		slide(route.exit, '0px', 'calc(-1 * var(--traffic-length))', options)
	}
	const remove = () => route.group.remove()
	return fade.finished.then(remove, remove)
}

function frameEdge(frame: Frame, x: number, y: number, offset: number)
{
	const innerWidth  = frame.halfWidth - frame.rounding
	const innerHeight = frame.halfHeight - frame.rounding
	const outerRadius = frame.rounding + frame.strokeWidth / 2 + frameGap
	let   inside      = 0
	let   outside     = innerWidth + innerHeight + outerRadius

	// Find where the lane crosses the rounded outline enlarged by the stroke and the gap.
	while (outside - inside > .001) {
		const distance = (inside + outside) / 2
		const dx       = Math.max(0, Math.abs(x * distance - y * offset) - innerWidth)
		const dy       = Math.max(0, Math.abs(y * distance + x * offset) - innerHeight)
		if (dx * dx + dy * dy < outerRadius * outerRadius) {
			inside = distance
		}
		else {
			outside = distance
		}
	}
	return outside
}

function graphic<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {})
{
	const node = document.createElementNS(svg, tag)
	for (const [name, value] of Object.entries(attributes)) {
		node.setAttribute(name, String(value))
	}
	return node
}

export function moveRoutes(movements: Movement[], signal: AbortSignal)
{
	if (!movements.length) return

	// A shared turn preserves the circular order of clients even when a route crosses the start angle.
	const average = movements.reduce((sum, { route, to }) => sum + to - route.angle, 0) / movements.length
	const offset  = Math.round(-average / turn) * turn
	const paths   = movements.map(({ route, to }) => ({ route, from: route.angle, to: to + offset }))
	if (paths.every(({ from, to }) => Math.abs(to - from) < .001)) return

	if (motion.matches) {
		for (const { route, to } of paths) {
			positionRoute(route, to)
		}
		return
	}

	return new Promise<void>(resolve => {
		const start = performance.now()
		let   frame = requestAnimationFrame(step)

		function stop()
		{
			cancelAnimationFrame(frame)
			signal.removeEventListener('abort', stop)
			resolve()
		}

		function step(now: number)
		{
			const time     = Math.min(1, (now - start) / trafficDuration)
			const progress = time * time * (3 - 2 * time)
			for (const { route, from, to } of paths) {
				positionRoute(route, from + (to - from) * progress)
			}
			if (time < 1) {
				frame = requestAnimationFrame(step)
			}
			else {
				stop()
			}
		}

		signal.addEventListener('abort', stop, { once: true })
	})
}

export function playPacket(route: TrafficRoute, { author, colour, direction, kind }: TrafficMessage)
{
	const icon       = kind ? trafficIcons[kind] : 'unknown'
	const link       = route[direction]
	const previous   = link.lastPacket
	const now        = Number(document.timeline.currentTime)
	const separation = motion.matches ? trafficDuration : trafficPacketDelay
	const gap        = ((author !== undefined) && (author === previous?.author)) ? 0 : separation
	const startTime  = previous ? Math.max(now, previous.start + gap) : now
	const delay      = startTime - now
	const count      = link.icons.get(icon) ?? 0
	if (gap && (delay > 0) && (count >= iconLimit)) {
		return Promise.resolve()
	}

	const options = { delay, duration: trafficDuration }
	link.lastPacket = { author, start: startTime }
	link.icons.set(icon, count + 1)

	const inward = direction === 'incoming'
	const start  = 'var(--traffic-' + direction + '-start)'
	const end    = 'var(--traffic-' + direction + '-end)'
	const packet = graphic('g', {
		class: 'traffic-packet ' + direction,
		'aria-hidden': 'true',
		'data-icon': icon,
		'data-kind': kind ?? 'unknown'
	})
	const badge  = graphic('g', { transform: 'translate(0 ' + (inward ? -lane : lane) + ')' })
	const glyph  = graphic('use', { href: '#traffic-icon-' + icon, x: -9, y: -9, width: 18, height: 18 })
	packet.style.color = colour ?? trafficColours[icon]
	badge.append(glyph)
	packet.append(badge)
	route.packets.append(packet)

	const animation = motion.matches
		? packet.animate({ opacity: [1, 0], transform: 'translateX(' + end + ')' }, options)
		: packet.animate({ opacity: [1, 1], transform: [start, end].map(x => 'translateX(' + x + ')') }, options)
	const remove = () => {
		packet.remove()
		const remaining = (link.icons.get(icon) ?? 1) - 1
		if (remaining) {
			link.icons.set(icon, remaining)
		}
		else {
			link.icons.delete(icon)
		}
	}
	return animation.finished.then(remove, remove)
}

function positionMask(mask: SVGRectElement, from: number, to: number)
{
	const length = to - from + 8
	mask.setAttribute('x', String(from - 4))
	mask.setAttribute('width', String(length))
	return length
}

function positionRoute(route: TrafficRoute, angle: number)
{
	const x     = Math.cos(angle)
	const y     = Math.sin(angle)
	const track = route.track

	route.angle = angle
	route.node.setAttribute('transform', 'translate(' + (centerX + radius * x) + ' ' + (centerY + radius * y) + ')')
	track.setAttribute('transform', 'translate(' + centerX + ' ' + centerY + ') rotate(' + angle * 180 / Math.PI + ')')
	track.style.setProperty('--traffic-angle', angle + 'rad')

	let from       = Infinity
	let nearClient = Infinity
	let nearServer = -Infinity
	let to         = -Infinity
	for (const direction of ['incoming', 'outgoing'] as const) {
		const inward     = direction === 'incoming'
		const offset     = inward ? -lane : lane
		const serverEdge = frameEdge(serverFrame, x, y, offset)
		const clientEdge = radius - frameEdge(clientFrame, -x, -y, -offset)
		const start      = inward ? clientEdge : serverEdge
		const end        = inward ? serverEdge : clientEdge
		const { mask, path } = route[direction]
		const length        = positionMask(mask, serverEdge, clientEdge)
		path.setAttribute('d', 'M' + start + ' ' + offset + ' H' + end)
		track.style.setProperty('--traffic-' + direction + '-start', start + 'px')
		track.style.setProperty('--traffic-' + direction + '-end', end + 'px')
		track.style.setProperty('--traffic-' + direction + '-length', length + 'px')
		from = Math.min(from, serverEdge)
		to   = Math.max(to, clientEdge)
		nearServer = Math.max(nearServer, serverEdge)
		nearClient = Math.min(nearClient, clientEdge)
	}
	track.style.setProperty('--traffic-length', positionMask(route.exit, from, to) + 'px')
	const width = nearClient - nearServer
	route.serverCut.setAttribute('transform', 'translate(' + (nearServer + width / 4) + ' 0)')
	route.clientCut.setAttribute('transform', 'translate(' + (nearClient - width / 4) + ' 0)')
}

export function renderTrafficLegend(list: HTMLElement)
{
	for (const kind of Object.keys(trafficLabels) as (keyof typeof trafficLabels)[]) {
		const item = document.createElement('li')
		item.append(trafficIcon(kind), trafficLabels[kind])
		list.append(item)
	}
}

export function trafficIcon(kind: keyof typeof trafficIcons | 'unknown')
{
	const name = (kind === 'unknown') ? kind : trafficIcons[kind]
	const icon = graphic('svg', { 'aria-hidden': 'true', 'data-icon': name, viewBox: '0 0 20 20' })
	icon.style.color = trafficColours[name]
	icon.append(graphic('use', { href: '#traffic-icon-' + name, width: 20, height: 20 }))
	return icon
}

export function setRouteNetwork(route: TrafficRoute, client: TrafficClient)
{
	route.group.toggleAttribute('data-offline-client', Boolean(client.offlineClient))
	route.group.toggleAttribute('data-offline-server', Boolean(client.offlineServer))
}

function slide(target: SVGElement, from: string, to: string, options: KeyframeAnimationOptions)
{
	return target.animate({ transform: [from, to].map(x => 'translateX(' + x + ')') }, options)
}
