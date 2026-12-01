import assert                 from 'node:assert/strict'
import { spawn }              from 'node:child_process'
import { once }               from 'node:events'
import { mkdtemp }            from 'node:fs/promises'
import { readFile }           from 'node:fs/promises'
import { rm }                 from 'node:fs/promises'
import { createServer }       from 'node:http'
import { tmpdir }             from 'node:os'
import { extname }            from 'node:path'
import { join }               from 'node:path'
import test                   from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath }        from 'node:url'

import { errorsIn, openBrowser } from './browser-helpers.js'

const launcher = fileURLToPath(new URL('../demo/dist/server.js', import.meta.url))
const registry = 'itrocks-sync-runtime'

async function checkStaticDemo(t, context, dashboard)
{
	const page   = await context.newPage()
	const prefix = '/checkout/sync/'
	const types  = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript' }
	let   published = false
	errorsIn(t, page)
	const host = createServer(async (request, response) => {
		const path = new URL(request.url, 'http://localhost').pathname
		if (!path.startsWith(prefix)) {
			response.writeHead(404).end()
			return
		}
		const relative = path.slice(prefix.length)
		if (published && (relative === 'demo/dist/launcher.json')) {
			response.writeHead(200, { 'Content-Type': 'application/json' })
				.end(JSON.stringify({ dashboardPort: Number(new URL(dashboard).port) }))
			return
		}
		const file = new URL(relative === 'demo/' ? '../demo/index.html' : '../' + relative, import.meta.url)
		const type = types[extname(file.pathname)]
		const body = type && await readFile(file).catch(() => undefined)
		if (body) {
			response.writeHead(200, { 'Content-Type': type }).end(body)
		}
		else {
			response.writeHead(404).end()
		}
	})
	await once(host.listen(0, '127.0.0.1'), 'listening')
	t.after(() => new Promise(resolve => host.close(resolve)))
	await page.goto('http://localhost:' + host.address().port + prefix + 'demo/')
	const client = page.frameLocator('iframe[title="Client 1"]')
	const server = page.frameLocator('iframe[title="Server"]')
	await client.locator('#connection[data-status=unavailable]').waitFor()
	await page.getByRole('tab', { name: 'Server' }).click()
	await server.locator('#server-start').waitFor()
	assert.equal(await server.locator('#server-connections').textContent(), 'Demo server unavailable.')
	assert.equal(await server.locator('#server-connections + pre').innerText(),
		'cd @itrocks/sync/demo\nnpm install\nnpm run build\nnpm start')

	published = true
	await client.locator('#connection[data-status=connected]').waitFor({ state: 'attached' })
	await page.getByRole('tab', { name: 'Server' }).click()
	assert.equal(await client.locator('#client-endpoint').count(), 0)
	await server.locator('#server-state[data-state=active]').waitFor()
	assert.equal(await server.locator('#server-reason').isVisible(), false)
	assert.equal(await server.locator('a[href*="candidate="]').count(), 0)
	assert.doesNotMatch(await server.locator('main').innerText(),
		/ws(s)?:\/\/|active websocket endpoint|listening on port|the server relays/i)
	await observed(
		async () => (await server.locator('#server-connections').textContent()) === '3 connected clients',
		'The statically served Server panel reaches the runtime over HTTP')
	assert.equal(await server.locator('#server-start').isVisible(), false)
	await page.close()
}

function launch(stateDir)
{
	const processState = { output: '' }
	const child        = spawn(process.execPath, [launcher], {
		env: { ...process.env, HOST: '127.0.0.1', PORT: '0', SYNC_DEMO_STATE_DIR: stateDir },
		stdio: ['ignore', 'pipe', 'pipe']
	})
	const done = new Promise(resolve => child.once('close', resolve))
	child.on('error', error => { processState.output += '\n' + error.message })
	for (const stream of [child.stdout, child.stderr]) {
		stream.setEncoding('utf-8')
		stream.on('data', text => { processState.output += text })
	}
	return { child, done, processState }
}

async function observed(read, description, diagnostics = () => '')
{
	const deadline = Date.now() + 15_000
	let   error
	while (Date.now() < deadline) {
		try {
			const value = await read()
			if (value) return value
		}
		catch (failure) {
			error = failure
		}
		await delay(100)
	}
	assert.fail([description, error?.message, diagnostics()].filter(Boolean).join('\n'))
}

async function readRuntime(base)
{
	const response = await fetch(new URL('/server-runtime', base), { signal: AbortSignal.timeout(1_000) })
	assert.equal(response.status, 200)
	return response.json()
}

function recordSockets(page)
{
	const sockets = []
	page.on('websocket', socket => {
		const connection = { url: new URL(socket.url()), received: false, closed: false }
		sockets.push(connection)
		socket.on('framereceived', () => { connection.received = true })
		socket.on('close', () => { connection.closed = true })
	})
	return sockets
}

function running(candidate)
{
	return (candidate.child.exitCode === null) && (candidate.child.signalCode === null)
}

async function stop(candidate, signal)
{
	candidate.child.kill(signal)
	await observed(
		() => !running(candidate),
		'The active process stops on ' + signal,
		() => candidate.processState.output
	)
}

test('local standbys take over in sequence and the dashboard reconnects on the original URL', async t => {
	const stateDir   = await mkdtemp(join(tmpdir(), 'itrocks-sync-failover-'))
	const candidates = []
	t.after(async () => {
		const exited = Promise.all(candidates.map(candidate => candidate.done))
		for (const candidate of candidates.filter(running)) {
			candidate.child.kill('SIGTERM')
		}
		await Promise.race([exited, delay(2_000, undefined, { ref: false })])
		for (const candidate of candidates.filter(running)) {
			candidate.child.kill('SIGKILL')
		}
		await exited
		await rm(stateDir, { recursive: true, force: true })
	})
	const browser  = await openBrowser(t)
	const context  = await browser.newContext({ viewport: { width: 1200, height: 900 } })
	const page     = await context.newPage()
	const observer = await context.newPage()
	errorsIn(t, page, observer)

	const primary = launch(stateDir)
	candidates.push(primary)
	const url = await observed(
		() => /Sync demo at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(primary.processState.output)?.[1],
		'The first process advertises the dashboard',
		() => primary.processState.output
	)
	const initial = await readRuntime(url)
	assert.equal(initial.managed, true)
	assert.equal(initial.servers.find(server => server.id === initial.reference.id)?.state, 'active')
	assert.notEqual(initial.reference.port, Number(new URL(url).port))
	assert.equal(typeof initial.reference.heartbeat, 'number')
	await checkStaticDemo(t, context, url)

	const standbyCandidates = new Map()
	for (const number of [2, 3]) {
		const candidate = launch(stateDir)
		candidates.push(candidate)
		const standbyUrl = await observed(
			() => /Standby server view at (http:\/\/127\.0\.0\.1:\d+\/\S+)/.exec(candidate.processState.output)?.[1],
			'Server ' + number + ' advertises its standby view',
			() => candidate.processState.output
		)
		const id = new URL(standbyUrl).searchParams.get('candidate')
		assert.ok(id)
		standbyCandidates.set(id, candidate)
		if (number === 2) {
			await observer.goto(standbyUrl)
			await observed(
				async () => /standby/i.test(await observer.locator('#server-state').innerText({ timeout: 500 })),
				'The second process exposes its own standby status'
			)
		}
	}
	await observed(async () => {
		const runtime = await readRuntime(url)
		return (runtime.reference?.id === initial.reference.id)
			&& (runtime.servers.filter(server => server.state === 'active').length === 1)
			&& (runtime.servers.filter(server => server.state === 'standby').length === 2)
	}, 'Exactly one process is active before failover')

	const sockets = recordSockets(page)
	await page.goto(url)
	const dashboardUrl = page.url()
	const serverPanel  = page.frameLocator('iframe[title="Server"]')
	const clientPanel  = number => page.frameLocator('iframe[title="Client ' + number + '"]')
	const title        = number => clientPanel(number).locator('#order-title')
	const localRuntime = () => page.evaluate(key => JSON.parse(localStorage.getItem(key))?.runtime, registry)
	const live = () => sockets.filter(socket => socket.received && !socket.closed)

	await observed(
		() => (live().length === 3) && live().every(socket => Number(socket.url.port) === initial.reference.port),
		'All three clients use the active process’s dedicated WebSocket port'
	)
	await observed(
		async () => (await localRuntime())?.reference?.id === initial.reference.id,
		'The dashboard origin mirrors the current reference in localStorage'
	)
	for (const [pane, example] of [[serverPanel, '@itrocks/sync/standalone'], [clientPanel(1), '@itrocks/sync/client']]) {
		const source = await pane.locator('#source-code').textContent({ timeout: 3_000 })
		assert.ok(source.includes(example))
		assert.doesNotMatch(source, /localStorage|server-runtime|SYNC_DEMO_STATE_DIR|heartbeat/)
		assert.doesNotMatch(source, /\b(?:person|room)=|['"]demo:/)
	}

	await title(1).fill('Before failover')
	await observed(async () => await title(2).inputValue() === 'Before failover', 'Clients edit together before failover')

	let incumbent = primary
	let reference = initial.reference
	for (const signal of ['SIGTERM', 'SIGKILL']) {
		const previous = reference
		await stop(incumbent, signal)
		const promoted = await observed(async () => {
			const runtime = await readRuntime(url)
			return (runtime.reference && (runtime.reference.id !== previous.id)) ? runtime : false
		}, 'A standby resumes serving the original dashboard address')
		reference = promoted.reference
		incumbent = standbyCandidates.get(reference.id)
		assert.ok(incumbent)
		assert.notEqual(reference.port, previous.port)
		assert.notEqual(reference.port, Number(new URL(url).port))
		assert.equal(promoted.servers.filter(server => server.state === 'active').length, 1)
		const retired = promoted.servers.find(server => server.id === previous.id)
		assert.equal(retired?.state, 'stopped')
		assert.ok(retired.reason)

		await observed(
			async () => (await localRuntime())?.reference?.id === reference.id,
			'localStorage mirrors the promoted server without navigating the dashboard'
		)
		await observed(
			() => (live().length === 3) && live().every(socket => Number(socket.url.port) === reference.port),
			'All three browser clients reconnect only on the promoted process’s dedicated port'
		)
		assert.equal(page.url(), dashboardUrl)

		const stoppedUrl = new URL('/server-view.html', url)
		stoppedUrl.searchParams.set('candidate', retired.id)
		await observer.goto(stoppedUrl.href)
		await observed(
			async () => (await observer.locator('#server-reason').innerText({ timeout: 500 })).includes(retired.reason),
			'The retired server view displays why it stopped'
		)
		const draft = 'After failover from ' + signal
		await title(2).fill(draft)
		await observed(async () => await title(1).inputValue() === draft, 'Connected clients resume synchronising')
	}
})
