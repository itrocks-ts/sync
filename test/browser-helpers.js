import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium, firefox } from 'playwright'
import { createDemoServer } from '../demo/dist/server.js'

const engines = { chromium, firefox }

export async function openBrowser(t, engine = process.env.SYNC_BROWSER ?? 'chromium')
{
	const browser = await engines[engine].launch({ executablePath: process.env.SYNC_BROWSER_EXECUTABLE })
	t.after(() => browser.close())
	return browser
}

export async function startDemo(t, fixtures = {})
{
	const { server, collaboration } = createDemoServer()
	const app = server.listeners('request')[0]
	server.off('request', app)
	server.on('request', (request, response) => {
		const path = new URL(request.url, 'http://localhost').pathname
		const markup = fixtures[path]
		if (typeof markup !== 'string') {
			app(request, response)
			return
		}
		response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
		response.end('<!doctype html><meta charset="utf-8">' + markup)
	})
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	t.after(async () => {
		collaboration.close()
		await new Promise(resolve => server.close(resolve))
	})
	return { url: 'http://127.0.0.1:' + server.address().port, server, collaboration }
}

export async function serveDemo(t, fixtures)
{
	return (await startDemo(t, fixtures)).url
}

export async function eventually(predicate, message, debug)
{
	let failure
	for (let attempt = 0; attempt < 120; attempt ++) {
		try {
			if (await predicate()) return
		}
		catch (error) {
			failure = error
		}
		await new Promise(resolve => setTimeout(resolve, 25))
	}
	assert.fail(message + (failure ? '\n' + String(failure) : '') + (debug ? '\n' + JSON.stringify(debug()) : ''))
}

export function errorsIn(t, ...pages)
{
	const errors = []
	for (const page of pages) {
		page.on('pageerror', error => errors.push(error.message))
	}
	t.after(() => assert.deepEqual(errors, []))
}

export function observeWire(page)
{
	const traffic = []
	page.on('websocket', socket => {
		for (const [event, direction] of [['framesent', 'out'], ['framereceived', 'in']]) {
			socket.on(event, ({ payload }) => {
				try {
					traffic.push({ direction, ...JSON.parse(payload.toString()) })
				}
				catch {
					// Test messages are JSON strings.
				}
			})
		}
	})
	return traffic
}

export async function openPair(t, paths = ['/client.html?person=alex', '/client.html?person=sam'])
{
	const browser = await openBrowser(t)
	const url = await serveDemo(t)
	const first = await browser.newPage({ viewport: { width: 1120, height: 760 } })
	const second = await browser.newPage({ viewport: { width: 1120, height: 760 } })
	errorsIn(t, first, second)
	const firstWire = observeWire(first)
	const secondWire = observeWire(second)
	await Promise.all([first.goto(url + paths[0]), second.goto(url + paths[1])])
	await Promise.all([
		eventually(() => firstWire.some(message => message.type === 'history'), 'Alex joins'),
		eventually(() => secondWire.some(message => message.type === 'history'), 'Sam joins')
	])
	return { browser, first, firstWire, second, secondWire, url }
}

export async function dragText(page, field, start, end, additive)
{
	await field.scrollIntoViewIfNeeded()
	const bounds = await field.boundingBox()
	const points = await field.evaluate(async (control, offsets) => {
		const resource = performance.getEntriesByType('resource').find(entry =>
			new URL(entry.name).pathname.endsWith('/client/plugins/cursor/geometry.js'))
		const { editableGeometry, TextControlMirror } = await import(resource.name)
		const mirror = control.isContentEditable ? undefined : new TextControlMirror(control.ownerDocument)
		const bounds = control.getBoundingClientRect()
		const result = offsets.map(offset => {
			const selection = { anchor: offset, focus: offset }
			const { caret } = mirror ? mirror.measure(control, selection) : editableGeometry(control, selection)
			return { x: caret.x - bounds.x, y: caret.y + caret.height / 2 - bounds.y }
		})
		mirror?.destroy()
		return result
	}, [start, end])
	const [from, to] = points.map(point => ({ x: bounds.x + point.x, y: bounds.y + point.y }))
	if (additive) await page.keyboard.down('Control')
	await page.mouse.move(from.x, from.y)
	await page.mouse.down()
	await page.mouse.move(to.x, to.y, { steps: 8 })
	await page.mouse.up()
	if (additive) await page.keyboard.up('Control')
}
