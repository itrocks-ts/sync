import type { RuntimeSnapshot } from './runtime-state.js'

interface RuntimeRecord
{
	receivedAt: number
	runtime: RuntimeSnapshot
}

const directory = new URL('.', location.href)
const dashboard = directory.pathname.endsWith('/dist/')
	? new URL('../', directory)
	: directory
const storageKey = ['/', '/demo/'].includes(dashboard.pathname)
	? 'itrocks-sync-runtime'
	: ('itrocks-sync-runtime:' + dashboard.pathname)
const pollDelay   = 1000
const maxAge      = 4500
const fetchLimit  = 1800

async function discover(signal: AbortSignal, known: RuntimeSnapshot | undefined)
{
	if (known?.dashboardPort && isLocalHTTP()) {
		const runtime = await readLauncher(known.dashboardPort, signal)
		if (runtime) return runtime
	}
	const direct = await fetchJSON<Partial<RuntimeSnapshot>>(new URL('./server-runtime', dashboard), signal)
	if (validRuntime(direct)) return direct
	if (!isLocalHTTP()) return

	const launcher = await fetchJSON<{ dashboardPort?: number }>(new URL('./launcher.json', location.href), signal)
	if (validPort(launcher?.dashboardPort)) {
		return readLauncher(launcher.dashboardPort, signal)
	}
}

async function fetchJSON<T>(url: URL, signal: AbortSignal): Promise<T | undefined>
{
	try {
		const response = await fetch(url, { cache: 'no-store', signal })
		if (response.ok) {
			return await response.json()
		}
	}
	catch {
		// The launcher or the web server can be offline during failover.
	}
}

function isLocalHTTP()
{
	const host = location.hostname
	return (location.protocol === 'http:') && (
		(host === 'localhost') || host.endsWith('.localhost') || (host === '[::1]')
		|| /^127\.(\d{1,3}\.){2}\d{1,3}$/.test(host)
	)
}

function validPort(port: unknown): port is number
{
	return (typeof port === 'number') && Number.isInteger(port) && (port > 0) && (port <= 65_535)
}

function validRuntime(runtime: Partial<RuntimeSnapshot> | null | undefined): runtime is RuntimeSnapshot
{
	const reference = runtime?.reference
	return !!runtime && Number.isFinite(runtime.observedAt)
		&& (typeof runtime.managed === 'boolean')
		&& (
			(reference === null)
			|| (
				(typeof reference?.id === 'string')
				&& validPort(reference.port)
				&& Number.isFinite(reference.heartbeat)
			)
		)
		&& Array.isArray(runtime.servers)
		&& runtime.servers.every(server => (typeof server?.id === 'string')
			&& ['active', 'standby', 'stopped'].includes(server.state))
}

function readRecord(value: string | null): RuntimeRecord | null
{
	try {
		if (value === null) return null
		const record: Partial<RuntimeRecord> | null = JSON.parse(value)
		if (record && (typeof record.receivedAt === 'number') && Number.isFinite(record.receivedAt)
			&& validRuntime(record.runtime)) {
			return { receivedAt: record.receivedAt, runtime: record.runtime }
		}
	}
	catch {
		// An unreadable entry does not prevent discovery by polling.
	}
	return null
}

async function readLauncher(dashboardPort: number, signal: AbortSignal)
{
	const url     = runtimeURL('./server-runtime', { dashboardPort })
	const runtime = await fetchJSON<Partial<RuntimeSnapshot>>(url, signal)
	if (validRuntime(runtime) && runtime.managed) {
		return { ...runtime, dashboardPort }
	}
}

function readStorage()
{
	try {
		return readRecord(localStorage.getItem(storageKey))
	}
	catch {
		return null
	}
}

function saveStorage(record: RuntimeRecord)
{
	try {
		localStorage.setItem(storageKey, JSON.stringify(record))
	}
	catch {
		// Polling also works with browser storage disabled.
	}
}

export function watchRuntime(onChange: (runtime: RuntimeSnapshot) => void)
{
	let   current: RuntimeRecord | null = null
	let   lastValue = ''
	let   request: AbortController | undefined
	let   stopped = false
	let   timer: number | undefined

	function publish()
	{
		const runtime = current && ((Date.now() - current.receivedAt) <= maxAge)
			? current.runtime
			: {
				observedAt: current?.runtime.observedAt ?? 0,
				managed: current?.runtime.managed ?? false,
				dashboardPort: current?.runtime.dashboardPort,
				reference: null,
				servers: current?.runtime.servers ?? [],
				unavailable: true
			}
		const value = JSON.stringify(runtime)
		if (value === lastValue) return
		lastValue = value
		onChange(runtime)
	}

	function adopt(record: RuntimeRecord | null)
	{
		if (!record || (record.receivedAt > Date.now())) return
		if (
			!current || ((Date.now() - current.receivedAt) > maxAge)
			|| (record.runtime.observedAt > current.runtime.observedAt)
			|| ((record.runtime.observedAt === current.runtime.observedAt) && (record.receivedAt > current.receivedAt))
		) {
			current = record
		}
	}

	async function poll()
	{
		adopt(readStorage())
		const age = current ? Date.now() - current.receivedAt : Infinity
		if (age >= pollDelay) {
			const controller = new AbortController()
			const limit      = window.setTimeout(() => controller.abort(), fetchLimit)
			request = controller
			try {
				const runtime = await discover(controller.signal, current?.runtime)
				if (!stopped && runtime) {
					const record = { receivedAt: Date.now(), runtime }
					adopt(readStorage())
					adopt(record)
					if (current === record) {
						saveStorage(record)
					}
				}
			}
			finally {
				clearTimeout(limit)
				request = undefined
			}
		}
		if (stopped) return
		publish()
		timer = window.setTimeout(poll, pollDelay)
	}

	function onStorage(event: StorageEvent)
	{
		if (event.key !== storageKey) return
		adopt(readRecord(event.newValue))
		publish()
	}

	window.addEventListener('storage', onStorage)
	const stored = readStorage()
	adopt(stored)
	if (stored && ((Date.now() - stored.receivedAt) <= maxAge)) {
		publish()
	}
	void poll()

	return () => {
		stopped = true
		window.removeEventListener('storage', onStorage)
		clearTimeout(timer)
		request?.abort()
	}
}

export function runtimeURL(path: string, runtime?: Pick<RuntimeSnapshot, 'dashboardPort'>)
{
	if (!isLocalHTTP() || !validPort(runtime?.dashboardPort)) {
		return new URL(path, dashboard)
	}
	const base = new URL('http://localhost/')
	base.port = String(runtime.dashboardPort)
	return new URL(path, base)
}

export function socketURL(path: string, runtime: RuntimeSnapshot)
{
	const url = new URL(path, location.href)
	url.protocol = (location.protocol === 'https:') ? 'wss:' : 'ws:'
	if (runtime?.managed && validPort(runtime.reference?.port) && isLocalHTTP()) {
		url.hostname = 'localhost'
		url.port = String(runtime.reference.port)
	}
	return url
}
