import { copy }                 from './copy.js'
import { element }              from './element.js'
import { bindDetachedNetwork }  from './network-button.js'
import './panel-focus.js'
import { bindPanel }            from './panel-settings.js'
import { readPreference }       from './preferences.js'
import { watchPreference }      from './preferences.js'
import { writePreference }      from './preferences.js'
import { runtimeURL }           from './runtime.js'
import { watchRuntime }         from './runtime.js'
import type { RuntimeSnapshot } from './runtime-state.js'
import type { ServerRecord }    from './runtime-state.js'
import type { ServerAdapter }   from './server-code.js'
import { serverCode }           from './server-code.js'
import { TrafficLog }           from './traffic-log.js'
import { TrafficView }          from './traffic-view.js'

const adapters     = element('.source-adapter')
const settings     = new URL(location.href)
const params       = settings.searchParams
const candidate    = params.get('candidate')
const clientList   = element('#server-clients')
const host         = (window.parent === window) ? window.opener : window.parent
const language     = element('#source-language')
const logPanel     = element<HTMLDetailsElement>('#server-log')
const output       = element('#server-connections')
const reason       = element('#server-reason')
const runtimeBox   = element('#server-runtime')
const source       = element('#source-code')
const sourceFile   = element('#source-file')
const startCommand = element('#server-start')
const state        = element('#server-state')
const trafficPanel = element<HTMLDetailsElement>('#server-traffic')
let   currentCode  = ''
let   latest: RuntimeSnapshot | undefined

bindPanel(element<HTMLDetailsElement>('.code-example'), params, 'scp', () => reportSettings(false))
bindPanel(logPanel, params, 'slp', () => reportSettings(false))
bindPanel(trafficPanel, params, 'stp', () => reportSettings(false))
bindDetachedNetwork(host, element('.network-actions'))
const traffic = new TrafficView(trafficPanel, params.get('room'), candidate, new TrafficLog(logPanel))

function describe(runtime: RuntimeSnapshot, server: ServerRecord | undefined)
{
	if (runtime.unavailable) return 'The server registry is unreachable.'
	if (!server) {
		return candidate ? 'This server instance is absent from the registry.' : 'Waiting for an active server.'
	}
	if (server.state === 'active') return ''
	if (server.reason) return server.reason
	if (server.state === 'standby') return 'Waiting for the active server to hand over.'
	return 'The server process has stopped.'
}

function renderRuntime(runtime: RuntimeSnapshot)
{
	latest = runtime
	traffic.setRuntime(runtime)
	runtimeBox.hidden = !runtime.managed
	if (!runtime.managed) return

	const servers  = runtime.servers
	const selected = candidate
		? servers.find(server => server.id === candidate)
		: (servers.find(server => server.id === runtime.reference?.id)
			?? servers.find(server => server.state === 'standby')
			?? servers[0])
	const stateName = runtime.unavailable ? 'unavailable' : selected?.state
		?? (candidate ? 'unknown' : 'waiting')
	const detail = describe(runtime, selected)
	if (state.dataset.state !== stateName) {
		state.dataset.state = stateName
		state.textContent = stateName[0].toUpperCase() + stateName.slice(1)
	}
	if (reason.textContent !== detail) {
		reason.textContent = detail
	}
	reason.hidden = !detail
}

async function refresh()
{
	const unavailable = latest?.unavailable
	let clientNames = ''
	let text        = 'Discovering the demo server…'
	if (unavailable) {
		text = 'Demo server unavailable.'
	}
	else if (latest) {
		try {
			const url = runtimeURL('./server-status', latest)
			url.searchParams.set('room', params.get('room') ?? '')
			const response = await fetch(url, { signal: AbortSignal.timeout(1800) })
			const { clients }: { clients: string[] } = await response.json()
			const names = clients.toSorted((first, second) => first.localeCompare(second))
			text = names.length
				? names.length + ' connected ' + (names.length === 1 ? 'client' : 'clients')
				: 'No connected client'
			clientNames = names.join(', ') || 'Waiting for clients'
		}
		catch {
			text = 'Connection status unavailable'
		}
	}
	if (output.textContent !== text) {
		output.textContent = text
	}
	startCommand.hidden = !unavailable
	if (clientList.textContent !== clientNames) {
		clientList.textContent = clientNames
	}
	clientList.hidden = !clientNames
	setTimeout(refresh, 1500)
}

function reportSettings(ready: boolean)
{
	if (location.href !== settings.href) {
		history.replaceState(history.state, '', settings)
	}
	host?.postMessage({ type: 'demo-view', ready, url: settings.href }, location.origin)
}

function showTraffic()
{
	// The dashboard load also waits for the initial client frames.
	const dashboard = window.frameElement?.ownerDocument.defaultView
	if (dashboard && (dashboard.document.readyState !== 'complete')) {
		dashboard.addEventListener('load', () => traffic.showDiagram(), { once: true })
		return
	}
	traffic.showDiagram()
}

function updateSource()
{
	const adapter = element<HTMLInputElement>('input:checked', adapters).value as ServerAdapter
	const typescript = language.ariaChecked === 'true'
	currentCode = serverCode(adapter, typescript)
	sourceFile.textContent = typescript ? 'server.mts' : 'server.mjs'
	source.textContent = currentCode
	window.Prism?.highlightElement(source)
}

function readAdapter()
{
	const saved = readPreference('webServer')
	const value = ((saved === 'fastify') || (saved === 'express')) ? saved : 'standalone'
	for (const option of adapters.querySelectorAll<HTMLInputElement>('input')) {
		option.checked = option.value === value
	}
}

function readLanguage()
{
	language.ariaChecked = String(readPreference('programmingLanguage') === 'ts')
}

adapters.addEventListener('change', () => {
	writePreference('webServer', element<HTMLInputElement>('input:checked', adapters).value)
	updateSource()
})
language.addEventListener('click', () => {
	const typescript = language.ariaChecked !== 'true'
	language.ariaChecked = String(typescript)
	writePreference('programmingLanguage', typescript ? 'ts' : 'js')
	updateSource()
})
element('#copy').addEventListener('click', () => {
	copy(currentCode, element('#copy-status'))
})
watchPreference('programmingLanguage', () => {
	readLanguage()
	updateSource()
})
watchPreference('webServer', () => {
	readAdapter()
	updateSource()
})
readLanguage()
readAdapter()
updateSource()
watchRuntime(renderRuntime)
window.addEventListener('load', showTraffic, { once: true })
refresh()
reportSettings(true)
