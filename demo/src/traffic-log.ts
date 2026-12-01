import type { PrismToken }        from './demo.js'
import { element }                from './element.js'
import { trafficIcon }            from './traffic-diagram.js'
import { trafficLabels }          from './traffic-diagram.js'
import { maxTrafficLogBytes }     from './traffic.js'
import { trafficColour }          from './traffic.js'
import type { TrafficLogMessage } from './traffic.js'

type LogKind = TrafficLogMessage['kind']

interface LogEntry
{
	kind: LogKind
	node: HTMLLIElement
	size: number
}

const encoder    = new TextEncoder()
const maxEntries = 250

function highlightJson(code: HTMLElement, payload: string)
{
	const prism = window.Prism
	const json  = prism?.languages.json
	if (!prism || !json) return

	try {
		JSON.parse(payload)
	}
	catch {
		return
	}

	code.className = 'language-json'
	code.textContent = ''
	// Keep the raw characters when rendering Prism's tokens.
	for (const token of prism.tokenize(payload, json)) {
		code.append(renderToken(token))
	}
}

function renderToken(token: PrismToken): Node
{
	if (typeof token === 'string') {
		return document.createTextNode(token)
	}

	const span    = document.createElement('span')
	const content = Array.isArray(token.content) ? token.content : [token.content]
	span.className = 'token ' + token.type
	span.append(...content.map(renderToken))
	return span
}

export class TrafficLog
{

	private readonly empty    = element('#traffic-log-empty')
	private readonly entries: LogEntry[] = []
	private readonly excluded = new Set<LogKind>()
	private readonly list     = element('#traffic-log-entries')
	private readonly reset    = element<HTMLButtonElement>('#traffic-log-reset')
	private readonly scroll   = element('#traffic-log-scroll')
	private readonly status   = element('#traffic-log-status')
	private bytes      = 0
	private following  = true

	constructor(private readonly details: HTMLDetailsElement)
	{
		const filters = element('#traffic-log-filters')
		const labels  = { ...trafficLabels, unknown: 'Unclassified message' }
		for (const kind of Object.keys(labels) as LogKind[]) {
			const button = document.createElement('button')
			const label  = (kind === 'unknown') ? labels[kind] : labels[kind] + ' (' + kind + ')'

			button.type        = 'button'
			button.title       = label
			button.ariaLabel   = label
			button.ariaPressed = 'true'
			button.append(trafficIcon(kind))
			button.addEventListener('click', () => this.filter(button, kind))
			filters.append(button)
		}
		this.reset.addEventListener('click', () => {
			this.bytes          = 0
			this.entries.length = 0
			this.following      = true
			this.list.replaceChildren()
			this.updateScroll()
		})
		this.scroll.addEventListener('scroll', () => {
			if (details.open) {
				this.following = (this.scroll.scrollHeight - this.scroll.clientHeight - this.scroll.scrollTop) <= 1
			}
		})
		details.addEventListener('toggle', () => this.updateScroll())
	}

	append(data: string)
	{
		const size = encoder.encode(data).byteLength
		if (size > maxTrafficLogBytes) return

		const { excluded, kind, letter, payload, source, targets, time, transactionTime } =
			JSON.parse(data) as TrafficLogMessage
		while ((this.entries.length >= maxEntries) || (this.bytes + size > maxTrafficLogBytes)) {
			const oldest = this.entries.shift()!
			this.bytes -= oldest.size
			oldest.node.remove()
		}

		const code     = document.createElement('code')
		const envelope = document.createElement('div')
		const names    = targets.join(', ')
		const node     = document.createElement('li')
		const raw      = document.createElement('pre')
		const route    = document.createElement('span')

		node.hidden = this.excluded.has(kind)
		node.style.borderInlineStartColor = letter ?? trafficColour(kind)

		envelope.className = 'traffic-log-envelope'
		route.className    = 'traffic-log-route'
		route.textContent  = source + ' → ' + (excluded ? ('all but ' + excluded) : names)
		route.title        = source + ' → ' + names
		code.textContent   = payload

		envelope.append(route)
		const displayedTime = transactionTime?.first ?? time
		if (displayedTime !== undefined) {
			const stamp = document.createElement('time')
			stamp.dateTime    = new Date(displayedTime).toISOString()
			stamp.textContent = stamp.dateTime.split('T')[1].slice(3, 12)
			stamp.title       = (transactionTime ? 'Transaction time ' : 'Server traffic time ') + stamp.dateTime
			if (transactionTime && (transactionTime.first !== transactionTime.last)) {
				stamp.title += ' – ' + new Date(transactionTime.last).toISOString()
			}
			envelope.append(stamp)
		}

		raw.append(code)
		highlightJson(code, payload)
		node.append(envelope, raw)
		this.list.append(node)
		this.entries.push({ kind, node, size })
		this.bytes += size
		this.updateScroll()
	}

	setStatus(text: string)
	{
		if (this.status.textContent !== text) {
			this.status.textContent = text
		}
	}

	private filter(button: HTMLButtonElement, kind: LogKind)
	{
		const enabled = this.excluded.delete(kind)
		if (!enabled) {
			this.excluded.add(kind)
		}
		button.ariaPressed = String(enabled)
		for (const entry of this.entries) {
			if (entry.kind === kind) {
				entry.node.hidden = !enabled
			}
		}
		this.updateScroll()
	}

	private updateScroll()
	{
		this.empty.hidden      = this.entries.some(({ node }) => !node.hidden)
		this.empty.textContent = this.entries.length ? 'No messages match the filters.' : 'Waiting for messages…'
		this.reset.disabled    = !this.entries.length
		if (this.following && this.details.open) {
			this.scroll.scrollTop = this.scroll.scrollHeight
		}
	}

}
