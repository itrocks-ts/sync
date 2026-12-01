import assert from 'node:assert/strict'
import test from 'node:test'
import { dragText, errorsIn, eventually, observeWire, openBrowser, serveDemo } from './browser-helpers.js'

test('the demo can enable cursor and range independently of field and focus sync', async t => {
	const browser = await openBrowser(t)
	const url = await serveDemo(t)
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
	errorsIn(t, page)
	await page.goto(url + '/demo/')
	const first = page.frameLocator('iframe[title="Client 1"]')
	const second = page.frameLocator('iframe[title="Client 2"]')
	const option = page.locator('[data-plugin=range]')
	const cursorOption = page.locator('[data-plugin=cursor]')
	assert.ok(await page.locator('[data-plugin=focus]').isChecked())
	assert.ok(await cursorOption.isChecked())
	assert.ok(await option.isChecked())
	await page.locator('#toggle-plugins').uncheck()
	await option.check()
	for (const client of [first, second]) {
		await eventually(async () => await client.locator('html').evaluate(html =>
			new URL(html.ownerDocument.URL).searchParams.get('plugins') === 'range'), 'The client applies range only')
		await client.locator('#connection[data-status=connected]').waitFor({ state: 'attached' })
	}
	assert.match(await first.locator('#source-code').textContent(), /plugins\s*: \[range\(\)\]/)

	const title = first.locator('#order-title')
	await title.click()
	await title.evaluate(input => input.setSelectionRange(1, 6))
	const selection = second.locator('.itrocks-sync-cursor-selection')
	await selection.waitFor()
	const caret = second.locator('.itrocks-sync-cursor-caret')
	assert.equal(await caret.count(), 0)
	assert.equal(await second.locator('.itrocks-sync-badge').count(), 0)
	await option.uncheck()
	await selection.waitFor({ state: 'detached' })
	await cursorOption.check()
	for (const client of [first, second]) {
		await eventually(async () => await client.locator('html').evaluate(html =>
			new URL(html.ownerDocument.URL).searchParams.get('plugins') === 'cursor'), 'The client applies cursor only')
		await client.locator('#connection[data-status=connected]').waitFor({ state: 'attached' })
	}
	assert.match(await first.locator('#source-code').textContent(), /plugins\s*: \[cursor\(\)\]/)
	await title.click()
	await title.evaluate(input => input.setSelectionRange(1, 6))
	await caret.waitFor()
	assert.equal(await selection.count(), 0)
	assert.equal(await second.locator('.itrocks-sync-badge').count(), 0)
})

test('the demo shares remembered selections in the title and notes across client switches', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1280, height: 900 } })
	errorsIn(t, page)
	const wire = observeWire(page)
	await page.goto(url + '/demo/')
	const first  = page.frameLocator('iframe[title="Client 1"]')
	const second = page.frameLocator('iframe[title="Client 2"]')
	for (const client of [first, second]) {
		await client.locator('#connection[data-status=connected]').waitFor({ state: 'attached' })
	}

	const title     = first.locator('#order-title')
	const notes     = first.locator('#order-notes')
	const highlight = second.locator('.itrocks-sync-cursor-selection')
	await title.click()
	await title.press('Home')
	await title.press('Shift+ArrowRight')
	await highlight.waitFor()
	const selection = await highlight.boundingBox()
	await second.locator('#order-title').click()
	await title.blur()
	await first.locator('.demo-text-selection .range').waitFor()
	await eventually(async () => {
		const box = await highlight.boundingBox({ timeout: 100 }).catch(() => null)
		return box?.x === selection.x && box?.width === selection.width
	}, 'The peer keeps the selection after the source panel loses focus')
	assert.ok(await second.locator('.itrocks-sync-cursor-caret').isVisible())

	await notes.fill('First line\nSecond line')
	await eventually(async () => (await second.locator('#order-notes').inputValue()) === 'First line\nSecond line',
		'Both clients show the same notes')
	await notes.evaluate(control => control.setSelectionRange(2, 15, 'backward'))
	await eventually(async () => (await highlight.count()) === 2, 'The peer highlights both lines')
	await second.locator('#order-title').click()
	await eventually(async () => (await highlight.count()) === 2, 'The peer keeps both lines after switching')
	assert.ok(wire.some(message => (message.direction === 'out') && (message.type === 'cursor')
		&& (message.position?.offset === 2)))

	await notes.press('End')
	await eventually(async () => (await highlight.count()) === 0, 'Collapsing the selection clears the highlights')
	assert.ok(await second.locator('.itrocks-sync-cursor-caret').isVisible())
})

test('the demo shares every virtually retained range in all three types of text field', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1280, height: 900 } })
	errorsIn(t, page)
	const wire = observeWire(page)
	await page.goto(url + '/demo/')
	const first  = page.frameLocator('iframe[title="Client 1"]')
	const second = page.frameLocator('iframe[title="Client 2"]')
	for (const client of [first, second]) {
		await client.locator('#connection[data-status=connected]').waitFor({ state: 'attached' })
	}

	const remote  = second.locator('.itrocks-sync-cursor-selection')
	const virtual = first.locator('.demo-text-selection .range')
	for (const id of ['order-title', 'order-notes', 'delivery-details']) {
		const field = first.locator('#' + id)
		await field.click()
		await dragText(page, field, 1, 5)
		await eventually(async () => (await remote.count()) === 1, id + ' starts with one highlight')
		await dragText(page, field, 12, 18, true)
		await eventually(async () => (await remote.count()) === 2, id + ' sends both disjoint highlights',
			() => wire.filter(message => message.type === 'range').slice(-8))
		const finalOffset = await field.evaluate(async control => {
			const { selectionOf } = await import('/dist/client/plugins/cursor/selection.js')
			return selectionOf(control)?.focus
		})
		await eventually(() => wire.some(({ direction, selection, type }) => (direction === 'in') && (type === 'range')
			&& (selection?.field.field === 'id:' + id) && (selection.ranges.length === 2)
			&& (selection.ranges[1].end === finalOffset)), id + ' relays the final range after dragging')
		await remote.last().evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
		const left  = await remote.first().boundingBox()
		const right = await remote.last().boundingBox()
		assert.ok(right.x > left.x + left.width, id + ' leaves the gap unhighlighted')

		await second.locator('#order-title').click()
		await field.blur()
		await eventually(async () => (await virtual.count()) === 2, id + ' keeps both virtual highlights after blur')
		assert.deepEqual(await remote.first().boundingBox(), left)
		assert.deepEqual(await remote.last().boundingBox(), right)
	}
})
