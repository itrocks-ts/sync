import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { errorsIn, eventually, observeWire, openBrowser, serveDemo } from './browser-helpers.js'

const markup = `<form id="cursor-form" style="padding: 45px">
	<label>Title <input id="text" value="alpha bravo charlie" style="width: 240px; font: 18px monospace"></label>
	<div id="editable" contenteditable="true" style="margin: 24px 0; font: 18px monospace; line-height: 26px">
	</div>
	<textarea id="textarea"></textarea><input id="private" type="password" value="secret">
</form>`

const marker = '.itrocks-sync-cursor'
const caret = `${marker}-caret`
const highlight = `${marker}-selection`

test('focus options configure each local indicator independently', async t => {
	const browser = await openBrowser(t)
	const url = await serveDemo(t, { '/cursors': markup })
	const pages = await Promise.all(['alex', 'sam', 'camille', 'jo'].map(async person => {
		const page = await browser.newPage()
		return { page, person, wire: observeWire(page) }
	}))
	errorsIn(t, ...pages.map(({ page }) => page))
	const options = [
		{ badge: false, border: false, caret: false },
		{ border: false, caret: false },
		{ badge: false, caret: false },
		{ badge: false, border: false, caret: true }
	]
	for (const [index, { page, person }] of pages.entries()) {
		await page.goto(url + '/cursors')
		await page.evaluate(async ({ person, options }) => {
			const { cursor, focus, range, sync } = await import('/dist/client/index.js')
			sync({ plugins: [cursor(), range(), focus(options)], server: '/@itrocks/sync?person=' + person })
		}, { person, options: options[index] })
	}
	await eventually(() => pages.every(({ wire }) => wire.some(message => message.type === 'history')), 'All peers join')
	const [source, badges, border, cursor] = pages.map(({ page }) => page)
	await source.locator('#text').focus()
	await source.locator('#text').evaluate(input => input.setSelectionRange(2, 8))
	for (const page of [badges, border, cursor]) {
		await page.locator(highlight).waitFor()
	}
	await badges.locator('.itrocks-sync-badge').waitFor()
	assert.equal(await badges.locator('.itrocks-sync-focus').evaluate(frame => frame.style.border), '')
	assert.equal(await badges.locator(caret).count(), 0)
	await border.locator('.itrocks-sync-focus').waitFor()
	assert.equal(await border.locator('.itrocks-sync-focus').evaluate(frame => frame.style.borderWidth), '2px')
	assert.equal(await border.locator('.itrocks-sync-badge').count(), 0)
	assert.equal(await border.locator(caret).count(), 0)
	assert.equal(await cursor.locator('.itrocks-sync-focus').count(), 0)
	assert.ok(await cursor.locator(caret).isVisible())
})

test('text cursors and ranges render in peer colours independently of focus and field sync', async t => {
	const browser = await openBrowser(t)
	const url = await serveDemo(t, { '/cursors': markup })
	const source = await browser.newPage()
	const peer = await browser.newPage()
	const late = await browser.newPage()
	errorsIn(t, source, peer, late)
	await peer.emulateMedia({ reducedMotion: 'reduce' })
	const wires = [source, peer, late].map(observeWire)
	async function mount(page, person, html, plugins) {
		await page.goto(url + '/cursors')
		await page.evaluate(async ({ person, html, plugins }) => {
			const api = await import('/dist/client/index.js')
			document.querySelector('#editable').innerHTML = html
			window.collaboration = api.sync({
				plugins: plugins.map(name => api[name]()), server: '/@itrocks/sync?person=' + person
			})
		}, { person, html, plugins })
	}
	const inline = '<b>First line</b><br>Second line'
	await mount(source, 'alex', '<div>First line</div><div>Second line</div>', ['cursor', 'range'])
	await mount(peer, 'sam', inline, ['cursor', 'focus', 'range'])
	await eventually(() => wires.slice(0, 2).every(wire => wire.some(message => message.type === 'history')), 'Both join')

	const input = source.locator('#text')
	await input.focus()
	await input.evaluate(control => control.setSelectionRange(2, 8, 'backward'))
	const peerCaret = peer.locator(caret)
	await eventually(async () => (await peer.locator(highlight).count()) === 1, 'The peer sees the input range')
	const box = await peer.locator(highlight).boundingBox()
	const backwards = await peerCaret.boundingBox()
	assert.ok(Math.abs(backwards.x - box.x) < 2)
	assert.ok(box.width > 40)
	assert.equal(await peer.locator(marker).evaluate(async element => {
		const { userColour } = await import('/dist/client/user-colour.js')
		const sample = document.createElement('span')
		sample.style.color = userColour({ id: 'alex', name: 'Alex' })
		return element.style.color === sample.style.color
	}), true)
	assert.equal(await peerCaret.evaluate(element => element.getAnimations().length), 0)
	assert.equal(await peer.locator('.itrocks-sync-badge').count(), 0)
	assert.equal(await source.locator(marker).count(), 0)

	await input.press('End')
	await eventually(async () => ((await peer.locator(highlight).count()) === 0)
		&& (((await peerCaret.boundingBox())?.x ?? 0) > box.x + box.width), 'Keyboard updates the cursor and clears the range')

	await source.locator('#editable').focus()
	await source.locator('#editable').evaluate(control => {
		const [line1, line2] = control.children
		window.getSelection().setBaseAndExtent(line1.firstChild, 1, line2.firstChild, 5)
	})
	await eventually(async () => (await peer.locator(highlight).count()) === 2, 'The selection spans both rendered lines')
	const textBox = await peer.locator('#editable').boundingBox()
	assert.ok((await peerCaret.boundingBox()).y > textBox.y + 20)
	const outgoing = wires[0].filter(message => (message.type === 'cursor') && (message.direction === 'out'))
	assert.deepEqual(outgoing.at(-1).position, { field: { field: 'id:editable' }, offset: 16 })

	await mount(late, 'camille', inline, ['cursor', 'range'])
	await eventually(async () => (await late.locator(highlight).count()) === 2, 'A late participant sees the current range')
	assert.deepEqual(await late.locator(caret).evaluate(element => {
		const [animation] = element.getAnimations()
		animation.pause()
		return [250, 850].map(time => {
			animation.currentTime = time
			return getComputedStyle(element).opacity
		})
	}), ['1', '0'])

	const screenshots = process.env.SYNC_SCREENSHOTS
	if (screenshots) {
		await mkdir(screenshots, { recursive: true })
		await peer.locator('#cursor-form').screenshot({ path: join(screenshots, 'remote-cursor-selection.png') })
	}
	await late.locator('#text').focus()
	await eventually(async () => (await peer.locator(caret).count()) === 2, 'Two other users have distinct cursors')
	await late.locator('#text').blur()
	await eventually(async () => (await peer.locator(caret).count()) === 1, 'Blurring leaves the other cursor intact')
	for (const page of [source, peer]) {
		await page.locator('#editable').evaluate(control => { control.innerHTML = 'First<br><br>' })
	}
	await source.locator('#editable').evaluate(control => {
		window.getSelection().setBaseAndExtent(control, 2, control, 2)
	})
	await eventually(async () => {
		const box = await peerCaret.boundingBox({ timeout: 500 }).catch(() => null)
		return ((await peer.locator(highlight).count()) === 0) && ((box?.y ?? 0) > textBox.y + 20)
	}, 'The blank line has a collapsed cursor', () => wires[1].slice(-6))
	await source.locator('#textarea').focus()
	await eventually(async () => {
		const box = await peerCaret.boundingBox()
		const area = await peer.locator('#textarea').boundingBox()
		return box && (box.y >= area.y) && (box.y < area.y + area.height)
	}, 'The cursor follows the focus to the textarea')
	await source.locator('#private').focus()
	await eventually(async () => (await peer.locator(marker).count()) === 0, 'Password focus clears the cursor')
	await input.focus()
	await eventually(async () => (await late.locator(marker).count()) === 1, 'Peer sees renewed input focus')
	await source.close()
	await eventually(async () => (await late.locator(marker).count()) === 0, 'Disconnect clears the marker')
	assert.ok(wires.every(wire => !wire.some(message => (message.type === 'push') && (message.direction === 'out'))))
})

test('range shares disjoint selections from an inactive Firefox with a late peer', async t => {
	const firefox = await openBrowser(t, 'firefox')
	const chromium = await openBrowser(t, 'chromium')
	const source   = await firefox.newPage()
	const peer     = await chromium.newPage()
	const late     = await firefox.newPage()
	const url      = await serveDemo(t, { '/disjoint': markup })
	errorsIn(t, source, peer, late)
	const wires = [source, peer, late].map(observeWire)

	async function mount(page, person) {
		await page.goto(url + '/disjoint')
		await page.evaluate(async person => {
			const { cursor, range, sync } = await import('/dist/client/index.js')
			document.querySelector('#editable').textContent = 'alpha bravo charlie delta'
			sync({ plugins: [cursor(), range()], server: '/@itrocks/sync?person=' + person })
		}, person)
	}
	await mount(source, 'alex')
	await mount(peer, 'sam')
	await eventually(() => wires.slice(0, 2).every(wire => wire.some(message => message.type === 'history')), 'Both join')

	const editable = source.locator('#editable')
	await editable.focus()
	async function select(ranges) {
		const captured = await editable.evaluate((control, ranges) => {
			const selection = window.getSelection()
			selection.removeAllRanges()
			for (const [start, end] of ranges) {
				const range = document.createRange()
				range.setStart(control.firstChild, start)
				range.setEnd(control.firstChild, end)
				selection.addRange(range)
			}
			return { count: selection.rangeCount, focus: selection.focusOffset }
		}, ranges)
		assert.equal(captured.count, ranges.length)
		return captured.focus
	}

	const highlights = peer.locator(highlight)
	const cursor = peer.locator(caret)
	const sourceFocus = await select([[0, 5], [12, 19]])
	await eventually(async () => (await highlights.count()) === 2, 'Chromium sees both noncontiguous ranges')
	await cursor.waitFor()
	const [first, second] = await Promise.all([highlights.first().boundingBox(), highlights.last().boundingBox()])
	assert.ok(second.x > first.x + first.width, 'The text between the two ranges remains unhighlighted')
	const cursorBox = await cursor.boundingBox()
	assert.ok(Math.abs(cursorBox.x - (second.x + second.width)) < 2, 'The caret follows the native active end')

	assert.equal(await select([[0, 2], [12, 19]]), sourceFocus)
	await eventually(async () => ((await highlights.first().boundingBox())?.width ?? Infinity) < first.width,
		'Changes in the first range propagate while the caret stays put')
	assert.deepEqual((await cursor.boundingBox()), cursorBox)
	await source.evaluate(() => window.dispatchEvent(new Event('blur')))
	await source.locator('.itrocks-sync-local-selection .range').nth(1).waitFor()
	await cursor.waitFor({ state: 'detached' })
	assert.equal(await highlights.count(), 2)
	await mount(late, 'camille')
	await eventually(async () => (await late.locator(highlight).count()) === 2, 'Firefox receives all current ranges on join')
	assert.equal(await late.locator('.itrocks-sync-badge').count(), 0)
	assert.equal(await late.locator(caret).count(), 0)
	await source.evaluate(() => window.dispatchEvent(new Event('focus')))
	await cursor.waitFor()
	assert.deepEqual(await cursor.boundingBox(), cursorBox)

	const screenshots = process.env.SYNC_SCREENSHOTS
	if (screenshots) {
		await mkdir(screenshots, { recursive: true })
		await peer.locator('#editable').screenshot({ path: join(screenshots, 'disjoint-selection.png') })
	}
	await editable.press('End')
	await select([[6, 11]])
	await eventually(async () => (await highlights.count()) === 1, 'A single range replaces the old selections')
	await select([[11, 11]])
	await eventually(async () => (await highlights.count()) === 0, 'Collapsing the selection leaves only the caret')
})
