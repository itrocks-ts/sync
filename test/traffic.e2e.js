import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { WebSocket } from 'ws'
import { errorsIn, eventually, openBrowser, serveDemo } from './browser-helpers.js'

async function captureMotion(page, name, arrival)
{
	await page.evaluate(({ name, arrival }) => {
		const server = document.querySelector('.traffic-server')
		const nodes = () => [...document.querySelectorAll('.traffic-client')]
		const client = nodes().find(node => node.textContent === name)
		const route = client.closest('[data-client]')
		const path = route.querySelector('.traffic-link.incoming')
		const outgoing = route.querySelector('.traffic-link.outgoing')
		const origin = server.getCTM()
		const initial = client.getCTM()
		const clientFrame = client.querySelector('rect')
		const serverFrame = server.querySelector('rect')

		function gap(link, at, frame)
		{
			const point = link.getPointAtLength(at).matrixTransform(link.getCTM())
				.matrixTransform(frame.getCTM().inverse())
			const left = frame.x.baseVal.value
			const top = frame.y.baseVal.value
			const radius = frame.rx.baseVal.value
			const right = left + frame.width.baseVal.value
			const bottom = top + frame.height.baseVal.value
			const style = getComputedStyle(frame)
			const border = style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth) / 2
			const x = Math.max(0, left + radius - point.x, point.x - right + radius)
			const y = Math.max(0, top + radius - point.y, point.y - bottom + radius)
			return Math.hypot(x, y) - radius - border
		}

		window.trafficMotion = []
		function record()
		{
			if (!window.trafficMotion) return
			const { e: x, f: y } = client.getCTM()
			const glyph = route.querySelector('.traffic-packet.incoming[data-kind="ping"] use')
			let iconDistance
			if (glyph) {
				const box = glyph.getBBox()
				const start = path.getPointAtLength(0).matrixTransform(path.getCTM())
				const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getCTM())
				const icon = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(glyph.getCTM())
				const dx = end.x - start.x
				const dy = end.y - start.y
				const projection = (dx * (icon.x - start.x) + dy * (icon.y - start.y)) / (dx * dx + dy * dy)
				const at = Math.max(0, Math.min(1, projection))
				iconDistance = Math.hypot(icon.x - start.x - at * dx, icon.y - start.y - at * dy)
			}
			window.trafficMotion.push({
				arrived: nodes().some(node => node.textContent === arrival),
				gaps: [
					gap(path, 0, clientFrame),
					gap(path, path.getTotalLength(), serverFrame),
					gap(outgoing, 0, serverFrame),
					gap(outgoing, outgoing.getTotalLength(), clientFrame)
				],
				iconDistance,
				radius: Math.hypot(x - origin.e, y - origin.f),
				time: performance.now(),
				travel: Math.hypot(x - initial.e, y - initial.f)
			})
			requestAnimationFrame(record)
		}
		record()
	}, { name, arrival })
}

async function connect(t, base, room, person, countBytes, structuredPresence)
{
	const url = new URL(base.replace(/^http/, 'ws') + '/@itrocks/sync')
	url.searchParams.set('person', person)
	url.searchParams.set('room', room)
	const socket = new WebSocket(url)
	if (countBytes) {
		const send = socket.send.bind(socket)
		socket.send = (data, ...options) => {
			countBytes(Buffer.byteLength(data))
			return send(data, ...options)
		}
	}
	t.after(() => socket.terminate())
	await new Promise((resolve, reject) => {
		socket.once('error', reject)
		socket.once('close', () => reject(new Error('Client ' + person + ' closed before joining')))
		socket.on('message', data => {
			countBytes?.(data.byteLength)
			const { type } = JSON.parse(data)
			if (type === 'hello') {
				socket.send(JSON.stringify({ known: [], session: 'demo:' + room, structuredPresence, type: 'join' }))
			}
			if (type === 'history') resolve()
		})
	})
	return socket
}

async function circle(chart, count)
{
	const spacing = await chart.evaluate(svg => {
		const center = svg.querySelector('.traffic-server').getCTM()
		const points = [...svg.querySelectorAll('.traffic-client')].map(node => {
			const position = node.getCTM()
			const x = position.e - center.e
			const y = position.f - center.f
			return { angle: Math.atan2(y, x), radius: Math.hypot(x, y) }
		}).sort((first, second) => first.angle - second.angle)
		return points.map(({ angle, radius }, index) => {
			const next = points[(index + 1) % points.length].angle
			return { gap: ((next - angle) + 2 * Math.PI) % (2 * Math.PI), radius }
		})
	})
	assert.equal(spacing.length, count)
	for (const { gap, radius } of spacing) {
		assert.ok(Math.abs(radius - spacing[0].radius) < .1, 'All clients sit on the same circle')
		assert.ok(Math.abs(gap - 2 * Math.PI / count) < .01, 'Clients are evenly spaced around the server')
	}
}

function push(socket, room, id, timestamp, value = id)
{
	const data = { address: { field: 'title' }, value }
	socket.send(JSON.stringify({
		session: 'demo:' + room,
		transactions: [{ client: 'test', data, id, timestamp, type: 'field' }],
		type: 'push'
	}))
}

test('the traffic diagram waits for the dashboard client assets', async t => {
	const browser = await openBrowser(t)
	const base    = await serveDemo(t)
	const room    = randomUUID().replaceAll('-', '')
	const page    = await browser.newPage({ viewport: { width: 1200, height: 800 } })
	const asset   = Promise.withResolvers()
	const server  = page.frameLocator('iframe[title="Server"]')
	const chart   = server.locator('.traffic-diagram')
	errorsIn(t, page)

	await page.route('**/dist/demo.js', async route => {
		await asset.promise
		await route.continue()
	})
	await page.goto(base + '/?room=' + room, { waitUntil: 'commit' })
	try {
		await server.getByRole('heading', { name: 'Server traffic' }).waitFor()
		await connect(t, base, room, 'guest-6')
		await eventually(async () => Number(await server.locator('#transmissions-total').textContent()) > 0,
			'The server receives traffic while the diagram is hidden')

		assert.ok(await chart.isVisible())
		assert.equal(await chart.locator('.traffic-server').isVisible(), false)
		assert.equal(await chart.locator('.traffic-client').count(), 0)
	}
	finally {
		asset.resolve()
	}
	await page.waitForLoadState('load')
	await chart.locator('.traffic-server').waitFor()
	await chart.locator('.traffic-client').first().waitFor()
})

test('the server shows live room statistics and sequences traffic and connection animations', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const room = randomUUID().replaceAll('-', '')
	const otherRoom = randomUUID().replaceAll('-', '')
	const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
	errorsIn(t, page)
	await page.addInitScript(() => {
		window.EventSource = class extends EventSource {
			constructor(...options) {
				super(...options)
				window.trafficStream = this
			}
		}
		const animate = Element.prototype.animate
		window.trafficAnimations = []
		Element.prototype.animate = function (frames, options) {
			const animation = animate.call(this, frames, options)
			if (this.closest('#traffic-clients')) {
				const entry = {
					colour: getComputedStyle(this).color,
					icon: this.querySelector('use')?.getAttribute('href'),
					kind: this.parentElement.matches('clipPath')
						? this.parentElement.id.split('-').at(-1)
						: this.getAttribute('class'),
					message: this.getAttribute('data-kind'),
					...animation.effect.getTiming(),
					start: performance.now()
				}
				window.trafficAnimations.push(entry)
				void animation.finished.then(() => { entry.finish = performance.now() }, () => {})
			}
			return animation
		}
	})
	await page.goto(base + '/server-view.html?room=' + room + '&stp=0')
	const duration = await page.evaluate(() => import('/traffic-diagram.js').then(module => module.trafficDuration))
	const half     = duration / 2
	page.setDefaultTimeout(Math.max(10000, 4 * duration))

	const counters = page.locator('#server-traffic #server-statistics')
	const statistics = () => counters.locator('#changes-forwarded, #transmissions-total, #transactions-stored')
		.allTextContents()
	const animations = () => page.evaluate(() => window.trafficAnimations.splice(0))
	const volume = counters.locator('#transmissions-volume')
	let payloadBytes = 0
	const countBytes = size => { payloadBytes += size }
	const matchesVolume = async () => {
		const size = await volume.textContent()
		const units = payloadBytes >= 1_000_000 ? 'Mo' : 'Ko'
		const scaled = payloadBytes / (units === 'Mo' ? 1_000_000 : 1000)
		return size === ' / ' + scaled.toLocaleString('en', { maximumFractionDigits: 2 }) + ' ' + units
	}
	await eventually(async () => (await statistics()).join() === '0,0,0', 'The room starts with empty server statistics')
	assert.equal(await counters.isVisible(), false)
	assert.equal(await volume.textContent(), ' / 0 Ko')
	await page.waitForFunction(() => window.trafficStream?.readyState === EventSource.OPEN)
	const fallback = await page.evaluate(() => {
		window.trafficStream.dispatchEvent(new MessageEvent('statistics', { data: '{"transmissions":0,"stored":0}' }))
		return [
			document.querySelector('#changes-forwarded').textContent,
			document.querySelector('#transmissions-volume').textContent
		]
	})
	assert.deepEqual(fallback, ['0', ' / 0 Ko'])
	await page.getByText('No connected client', { exact: true }).waitFor()
	assert.equal(await page.locator('#server-clients').textContent(), 'Waiting for clients')
	const connectionPanel = page.locator('section[aria-labelledby="connection-title"]')
	const emptyHeight = (await connectionPanel.boundingBox()).height
	const first = await connect(t, base, room, 'alex', countBytes)
	await eventually(async () => (await statistics()).join() === '0,4,0', 'Traffic is counted with the diagram closed')
	await eventually(matchesVolume, 'The volume includes received and sent bytes')
	await page.getByText('1 connected client', { exact: true }).waitFor()
	assert.equal((await connectionPanel.boundingBox()).height, emptyHeight)
	const toggle = page.getByText('Server traffic', { exact: true })
	await toggle.click()
	assert.equal(await counters.isVisible(), true)
	const chart = page.getByRole('img', { name: 'WebSocket server and connected clients' })
	await chart.getByText('Alex Morgan').waitFor()
	assert.equal(await page.locator('#traffic-key li').count(), 14)
	assert.equal(await chart.locator('#traffic-count').textContent(), '')
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
	assert.deepEqual(await animations(), [])

	await captureMotion(page, 'Alex Morgan', 'Sam Rivera')
	const second = await connect(t, base, room, 'sam', countBytes)
	await page.waitForFunction(() => window.trafficMotion.some(frame => frame.travel > 2))
	first.send(JSON.stringify({ sent: 1, type: 'ping' }))
	await chart.getByText('Sam Rivera').waitFor()
	const motion = await page.evaluate(() => {
		const result = window.trafficMotion
		window.trafficMotion = undefined
		return result
	})
	const arrival = motion.find(frame => frame.arrived)
	const during = motion.filter(frame => !frame.arrived && frame.travel > 2)
	assert.ok(during.length >= 2, 'The existing client moves before the arrival')
	const sampledDuration = (arrival ?? motion.at(-1)).time - during[0].time
	assert.ok(sampledDuration >= .75 * duration, 'Repositioning lasts for the configured duration')
	for (const frame of during) {
		assert.ok(Math.abs(frame.radius - motion[0].radius) < .1, 'Repositioning follows a circle')
	}
	assert.ok(motion.every(frame => frame.gaps.every(gap => Math.abs(gap - 8) < .02)),
		'Both ends of each arrow keep the same gap from their frames throughout the motion')
	const flying = during.filter(frame => frame.iconDistance !== undefined)
	assert.ok(flying.length >= 2, 'A packet remains visible during the repositioning')
	assert.ok(flying.every(frame => frame.iconDistance < 3), 'The packet follows the same repositioning as its arrow')
	await circle(chart, 2)
	await eventually(async () => (await statistics()).join() === '0,11,0', 'Presence, ping and pong are counted')
	const getAnimations = () => page.evaluate(() => window.trafficAnimations)
	await page.waitForFunction(() => {
		const current = window.trafficAnimations
		return (current.filter(event => event.message).length === 7) && current.every(event => event.finish)
	})
	const entry = await animations()
	assert.deepEqual(entry.filter(event => ['traffic-client', 'incoming', 'outgoing'].includes(event.kind))
		.map(event => [event.kind, event.delay, event.duration]), [
		['traffic-client', 0, half], ['incoming', 0, half], ['outgoing', half, half]
	])
	const hello = entry.find(event => event.message === 'hello')
	const join = entry.find(event => event.message === 'join')
	assert.ok(hello.start <= join.start, 'The hello is independent of the later join')
	for (const [message, icon] of [
		['hello', 'hello'],
		['history', 'history'],
		['join', 'join'],
		['ping', 'heartbeat'],
		['pong', 'heartbeat'],
		['presence', 'presence']
	]) {
		assert.equal(entry.find(event => event.message === message).icon, '#traffic-icon-' + icon)
	}

	push(first, room, 'first', 1)
	await eventually(async () => (await statistics()).join() === '1,14,1', 'Push, ack and broadcast are counted')
	await page.waitForFunction(() => {
		const current = window.trafficAnimations
		return (current.length === 3) && current.every(event => event.finish)
	})
	const [upload, ...downloads] = await animations()
	assert.equal(upload.kind, 'traffic-packet incoming')
	assert.equal(upload.message, 'push')
	assert.equal(upload.icon, '#traffic-icon-transaction')
	const alexNode = chart.locator('.traffic-client').filter({ hasText: 'Alex Morgan' })
	const alexColour = await alexNode.locator('rect').evaluate(node => getComputedStyle(node).stroke)
	assert.equal(upload.colour, alexColour)
	for (const download of downloads) {
		assert.equal(download.kind, 'traffic-packet outgoing')
		assert.ok(download.start >= upload.finish)
	}
	const broadcast = downloads.find(event => event.message === 'transactions')
	assert.equal(broadcast.icon, upload.icon)
	assert.equal(broadcast.colour, alexColour)
	assert.equal(downloads.find(event => event.message === 'ack').icon, '#traffic-icon-ack')
	assert.ok(downloads[1].start < downloads[0].finish, 'The ack and broadcast can run together')
	assert.ok([upload, ...downloads].every(event => event.duration === duration))

	push(first, room, 'first', 1)
	await eventually(async () => (await statistics()).join() === '1,16,1', 'A duplicate still has a push and an ack')
	push(first, room, 'later', 2)
	await eventually(async () => (await statistics()).join() === '2,19,1', 'Only the latest field value stays in memory')
	const outsider = await connect(t, base, otherRoom, 'camille')
	push(outsider, otherRoom, 'other', 3)
	const otherView = await browser.newPage()
	errorsIn(t, otherView)
	await otherView.goto(base + '/server-view.html?room=' + otherRoom)
	await otherView.locator('#transactions-stored').filter({ hasText: '1' }).waitFor()
	assert.equal(await otherView.locator('#changes-forwarded').textContent(), '0')
	const otherCounters = await otherView.locator('#server-statistics dd').allTextContents()
	assert.deepEqual(await statistics(), ['2', '19', '1'])
	await eventually(matchesVolume, 'Other rooms do not contribute to the volume')
	assert.equal(await chart.getByText('Camille Laurent').count(), 0)

	const extras = []
	for (const person of ['guest-7', 'jo', 'guest-6', 'camille', 'robin']) {
		extras.push(await connect(t, base, room, person, countBytes))
	}
	await chart.getByText('Showing 6 of 7 connected clients').waitFor()
	await chart.getByText('Robin Park').waitFor()
	await chart.getByText('Élias Vasseur').waitFor({ state: 'detached' })
	await circle(chart, 6)
	const seventh = extras[0]
	seventh.send(JSON.stringify({ sent: 1, type: 'ping' }))
	await eventually(async () => (await statistics()).join() === '2,61,1', 'Hidden clients still count in room traffic')

	const sam = chart.locator('.traffic-client').filter({ hasText: 'Sam Rivera' })
	const alex = chart.getByText('Alex Morgan')
	const samBefore = await sam.getAttribute('transform')
	first.close()
	await page.waitForFunction(() => [...document.querySelectorAll('.traffic-client')].some(node =>
		(node.textContent === 'Alex Morgan') && (Number(getComputedStyle(node).opacity) < .9)))
	assert.equal(await sam.getAttribute('transform'), samBefore, 'The other clients wait for the removal')
	await alex.waitFor({ state: 'detached' })
	await chart.getByText('Élias Vasseur').waitFor()
	await circle(chart, 6)
	const departure = (await animations()).find(event => event.kind === 'exit')
	assert.equal(departure.duration, duration)

	for (const message of [
		{ type: 'focus', field: 'title' },
		{ type: 'cursor', position: { field: 'title', offset: 1 } },
		{ type: 'range', selection: { field: 'title', ranges: [{ start: 1, end: 3 }] } },
		{ type: 'join', session: 'demo:' + otherRoom, known: [] },
		{ type: 'leave' }
	]) {
		second.send(JSON.stringify({ session: 'demo:' + room, ...message }))
	}
	await eventually(async () => (await getAnimations()).some(event => event.message === 'denied'),
		'The server indicates a denied join')
	const messages = await animations()
	for (const [message, icon] of [
		['cursor', 'text'], ['denied', 'denied'], ['focus', 'text'], ['leave', 'leave']
	]) {
		assert.equal(messages.find(event => event.message === message).icon, '#traffic-icon-' + icon)
	}
	assert.equal(await sam.isVisible(), true, 'Leaving a session does not close the WebSocket')
	const returning = await connect(t, base, room, 'alex', countBytes)
	second.close()
	await sam.waitFor({ state: 'detached' })
	await chart.getByText('Alex Morgan').waitFor()
	await chart.getByText('Élias Vasseur').waitFor()
	assert.deepEqual((await chart.locator('.traffic-client').allTextContents()).sort(), [
		'Alex Morgan', 'Camille Laurent', 'Jo Silva', 'Nora Benamar', 'Robin Park', 'Élias Vasseur'
	])
	assert.equal(await chart.locator('#traffic-count').textContent(), '')
	returning.send(Buffer.alloc(1024))
	await eventually(matchesVolume, 'Raw binary frame payloads count towards the volume')
	push(returning, room, 'large', 4, 'é'.repeat(90_000))
	await counters.locator('#changes-forwarded').filter({ hasText: '3' }).waitFor()
	await volume.filter({ hasText: /Mo$/ }).waitFor()
	await eventually(matchesVolume, 'The volume uses bytes for multibyte text and adds each recipient')
	assert.equal(await counters.locator('#changes-forwarded').textContent(), '3')

	const reset = page.getByRole('button', { name: 'Reset counters' })
	assert.ok((await reset.boundingBox()).x > (await toggle.boundingBox()).x)
	await reset.click()
	await eventually(async () => (await statistics()).join() === '0,0,1',
		'The reset clears accumulated counters while the journal remains available')
	assert.equal(await volume.textContent(), ' / 0 Ko')
	assert.deepEqual(await otherView.locator('#server-statistics dd').allTextContents(), otherCounters)
	await otherView.close()
	push(returning, room, 'after-reset', 5)
	await eventually(async () => (await statistics()).join() === '1,7,1', 'New changes count again after the reset')

	returning.close()
	for (const extra of extras) extra.close()
	await eventually(async () => (await statistics()).join() === '0,0,0', 'The last disconnect clears the counters')
	assert.equal(await volume.textContent(), ' / 0 Ko')
	await page.getByText('No connected client', { exact: true }).waitFor()
	assert.equal(await page.locator('#server-clients').textContent(), 'Waiting for clients')
	assert.equal(await page.locator('#server-traffic').getByText('Waiting for clients').count(), 0)
	await toggle.click()
	assert.equal(await chart.isVisible(), false)
	assert.equal(await counters.isVisible(), false)
})

test('the server log groups live recipients and supports filtering and reading older messages', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const room = randomUUID().replaceAll('-', '')
	const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
	errorsIn(t, page)
	await page.goto(base + '/server-view.html?room=' + room + '&stp=0')
	await page.waitForFunction(() => !document.querySelector('#traffic-reset').disabled)

	const first = await connect(t, base, room, 'alex')
	const second = await connect(t, base, room, 'sam', undefined, true)
	await connect(t, base, room, 'camille')
	const fourth = await connect(t, base, room, 'jo', undefined, true)
	await page.locator('#server-log > summary').click()
	assert.equal(await page.locator('#server-traffic').getAttribute('open'), null)
	assert.equal(await page.locator('#traffic-log-filters button').count(), 15)
	assert.deepEqual(await page.locator('#traffic-log-filters button').allTextContents(), Array(15).fill(''))

	const scroll = page.locator('#traffic-log-scroll')
	const entries = scroll.locator('li')
	const ofKind = (kind, marker) => entries.filter({
		has: page.locator('pre').filter({ hasText: new RegExp('"type"\\s*:\\s*"' + kind + '"') })
			.filter({ hasText: marker })
	})
	const envelope = (kind, marker) => ofKind(kind, marker).locator('.traffic-log-route')
	const colour = entry => entry.evaluate(node => getComputedStyle(node).borderLeftColor)
	first.send(JSON.stringify({
		type: 'cursor', session: 'demo:' + room, position: { field: { field: 'id:mixed-room' }, offset: 1 }
	}))
	const mixed = envelope('cursor', 'id:mixed-room')
	await mixed.filter({ hasText: 'Server → Camille Laurent' }).waitFor()
	assert.deepEqual(await mixed.allTextContents(), [
		'Alex Morgan → Server', 'Server → Sam Rivera, Jo Silva', 'Server → Camille Laurent'
	])

	push(first, room, 'grouped', 1)
	await envelope('transactions', 'grouped').waitFor()
	assert.equal(await envelope('push', 'grouped').textContent(), 'Alex Morgan → Server')
	assert.equal(await envelope('transactions', 'grouped').textContent(), 'Server → all but Alex Morgan')
	assert.equal(await envelope('transactions', 'grouped').getAttribute('title'),
		'Server → Sam Rivera, Camille Laurent, Jo Silva')
	const stamp = ofKind('transactions', 'grouped').locator('time')
	assert.equal(await stamp.textContent(), '00:00.001')
	assert.equal(await ofKind('ack', 'grouped').locator('time').textContent(), '00:00.001')
	const groupedColour = await colour(ofKind('push', 'grouped'))
	assert.equal(await ofKind('push', 'grouped').evaluate(node => getComputedStyle(node).borderLeftWidth), '6px')
	const pushIcon = page.getByRole('button', { name: 'Send changes (push)', exact: true }).locator('svg')
	assert.equal(groupedColour, await pushIcon.evaluate(icon => getComputedStyle(icon).color))
	assert.equal(await colour(ofKind('ack', 'grouped')), groupedColour)
	assert.equal(await colour(ofKind('transactions', 'grouped')), groupedColour)

	fourth.send(JSON.stringify({ session: 'demo:' + room, type: 'leave' }))
	await entries.filter({ hasText: 'Jo Silva → Server' }).filter({ hasText: '"type":"leave"' }).waitFor()
	await entries.last().filter({ hasText: '"type":"presence"' }).waitFor()
	push(first, room, 'listed', 2)
	await envelope('transactions', 'listed').waitFor()
	assert.equal(await envelope('transactions', 'listed').textContent(), 'Server → Sam Rivera, Camille Laurent')

	const relay = page.getByRole('button', { name: 'Relay changes (transactions)', exact: true })
	await relay.click()
	assert.equal(await relay.getAttribute('aria-pressed'), 'false')
	assert.equal(await ofKind('transactions', 'listed').isVisible(), false)
	push(first, room, 'filtered', 3)
	await ofKind('transactions', 'filtered').waitFor({ state: 'attached' })
	assert.equal(await ofKind('transactions', 'filtered').isVisible(), false)
	assert.equal(await ofKind('push', 'filtered').isVisible(), true)
	await relay.click()
	assert.equal(await ofKind('transactions', 'filtered').isVisible(), true)

	const rawPing = '{ "type": "ping", "sent": 1742 }'
	second.send(rawPing)
	second.send(rawPing)
	await eventually(async () => (await ofKind('ping', rawPing).count()) === 2, 'Repeated messages stay distinct')
	assert.deepEqual(await ofKind('ping', rawPing).locator('pre').allTextContents(), [rawPing, rawPing])
	assert.deepEqual(await ofKind('ping', rawPing).first().locator('.token.property').allTextContents(), ['"type"', '"sent"'])
	const rawJson = '{\r\n  "sample": "<b> \u00a0 </b>"\r\n}'
	second.send(rawJson)
	const sample = entries.locator('pre').filter({ hasText: '"sample"' })
	await sample.locator('.token.string').waitFor()
	assert.equal(await sample.textContent(), rawJson)
	assert.equal(await sample.locator('b').count(), 0)
	const bottom = () => scroll.evaluate(node => (node.scrollHeight - node.clientHeight - node.scrollTop) <= 1)
	await eventually(bottom, 'The log follows new traffic')
	await scroll.hover()
	await page.mouse.wheel(0, -180)
	await eventually(async () => !(await bottom()), 'Scrolling up pauses following')
	const position = await scroll.evaluate(node => node.scrollTop)
	push(first, room, 'paused', 4)
	await ofKind('transactions', 'paused').waitFor({ state: 'attached' })
	assert.equal(await scroll.evaluate(node => node.scrollTop), position)
	await page.mouse.wheel(0, 4000)
	await eventually(bottom, 'The log can be scrolled back to the bottom')
	push(first, room, 'resumed', 5)
	await ofKind('transactions', 'resumed').waitFor({ state: 'attached' })
	await eventually(bottom, 'Following resumes from the bottom')

	push(first, room, 'letter-first', 6)
	push(first, room, 'letter-second', 7)
	for (const marker of ['letter-first', 'letter-second']) {
		await ofKind('transactions', marker).waitFor({ state: 'attached' })
		assert.equal(await colour(ofKind('push', marker)), await colour(ofKind('ack', marker)))
		assert.equal(await colour(ofKind('push', marker)), await colour(ofKind('transactions', marker)))
	}
	assert.deepEqual(new Set([
		await colour(ofKind('push', 'letter-first')), await colour(ofKind('push', 'letter-second'))
	]), new Set([groupedColour, 'rgb(255, 196, 0)']))

	first.send(JSON.stringify({
		session: 'demo:' + room,
		transactions: [
			{ client: 'test', data: { address: { field: 'title' }, value: 'New title' },
				id: 'batch-first', timestamp: 62397, type: 'field' },
			{ client: 'test', data: { address: { field: 'notes' }, value: 'New notes' },
				id: 'batch-second', timestamp: 64901, type: 'field' }
		],
		type: 'push'
	}))
	const batch = ofKind('transactions', 'batch-second').locator('time')
	await batch.waitFor()
	assert.equal(await batch.textContent(), '01:02.397')
	assert.match(await batch.getAttribute('title'), /T00:01:02\.397Z – .*T00:01:04\.901Z$/)
	fourth.send(JSON.stringify({ known: [], session: 'demo:' + room, type: 'join' }))
	const history = ofKind('history', 'batch-second').locator('time')
	await history.waitFor()
	assert.equal(await history.textContent(), '01:02.397')

	for (const width of [390, 1000]) {
		await page.setViewportSize({ width, height: 800 })
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
	}
})

test('the server log evicts old bytes even when a filter hides them', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const room = randomUUID().replaceAll('-', '')
	const page = await browser.newPage()
	errorsIn(t, page)
	await page.goto(base + '/server-view.html?room=' + room + '&stp=0&slp=1')
	await page.waitForFunction(() => !document.querySelector('#traffic-reset').disabled)
	const client = await connect(t, base, room, 'alex')
	const entries = page.locator('#traffic-log-entries li')
	const filter = page.getByRole('button', { name: 'Unclassified message', exact: true })
	await filter.click()

	const first = entries.filter({ hasText: 'old oversized log sample' })
	const second = entries.filter({ hasText: 'new oversized log sample' })
	client.send('old oversized log sample ' + 'é'.repeat(275_000))
	await first.waitFor({ state: 'attached' })
	assert.equal(await first.isVisible(), false)
	client.send('new oversized log sample ' + 'é'.repeat(275_000))
	await second.waitFor({ state: 'attached' })
	assert.equal(await first.count(), 0)
	assert.equal(await second.isVisible(), false)

	client.send('x'.repeat(1_000_100))
	const summary = entries.filter({ hasText: 'Message exceeds the 1 MB log limit' })
	await summary.waitFor({ state: 'attached' })
	assert.equal(await summary.isVisible(), false)
	assert.equal(await second.count(), 1)

	const reset = page.getByRole('button', { name: 'Clear log' })
	const logHeading = page.getByRole('heading', { name: 'Server log' })
	assert.ok((await reset.boundingBox()).x > (await logHeading.boundingBox()).x)
	await reset.click()
	assert.equal(await entries.count(), 0)
	assert.equal(await reset.isDisabled(), true)
	assert.equal(await filter.getAttribute('aria-pressed'), 'false')
	client.send('after clearing the log')
	await entries.filter({ hasText: 'after clearing the log' }).waitFor({ state: 'attached' })
	assert.equal(await reset.isEnabled(), true)
})

test('traffic arrows space packets and suppress repeated icons that would wait', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const page = await browser.newPage()
	errorsIn(t, page)
	await page.goto(base + '/server-view.html')
	const delays = await page.evaluate(async () => {
		const { createRoute, playPacket } = await import('/traffic-diagram.js')
		const chart = document.querySelector('#traffic-clients')
		const first = createRoute({ colour: '#3569aa', id: 1, name: 'Alex' }, 0, 1)
		const second = createRoute({ colour: '#3569aa', id: 2, name: 'Sam' }, 1, 2)
		chart.append(first.group, second.group)
		function play(route, direction, kind, author) {
			const previous = route.packets.lastElementChild
			void playPacket(route, { author, client: 1, direction, kind })
			const packet = route.packets.lastElementChild
			if (packet === previous) return null
			return Math.round(packet.getAnimations()[0].effect.getTiming().delay)
		}
		return [
			play(first, 'incoming', 'ping'),
			play(first, 'incoming', 'ping'),
			play(first, 'outgoing', 'transactions', 1),
			play(first, 'outgoing', 'transactions', 1),
			play(first, 'outgoing', 'transactions', 2),
			play(first, 'outgoing', 'ack'),
			play(second, 'outgoing', 'transactions', 1),
			play(second, 'outgoing', 'transactions', 2),
			play(second, 'outgoing', 'transactions', 2),
			play(first, 'incoming', 'push', 1),
			play(first, 'incoming', 'push', 1),
			play(first, 'incoming', 'cursor'),
			play(first, 'incoming', 'range'),
			play(first, 'incoming', 'focus'),
			play(second, 'incoming', 'range'),
			play(first, 'incoming', 'leave')
		]
	})
	const spacing = delays[1]
	assert.ok(spacing > 0)
	assert.deepEqual(delays, [
		0, spacing, 0, 0, null, spacing, 0, spacing, spacing, 2 * spacing, 2 * spacing,
		3 * spacing, 4 * spacing, null, 0, 5 * spacing
	])
})
