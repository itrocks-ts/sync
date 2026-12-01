import assert from 'node:assert/strict'
import test from 'node:test'
import { people } from '../demo/dist/people.js'
import { errorsIn, eventually, observeWire, openBrowser, openPair, serveDemo } from './browser-helpers.js'

const clientCode = page => page.locator('summary').filter({ hasText: 'Client code' })
const languageChoice = (page, name) => page.getByRole('group', { name: 'Programming language' })
	.getByText(name, { exact: true })
const typeScriptChoice = page => page.locator('#source-language input[value=ts]')
const layouts = {
	1: 'Single panel view',
	2: 'Stacked view',
	3: 'Three-panel view',
	4: 'Grid view',
	side: 'Three panels with a tall right pane'
}
const layoutChoice = (page, count) => page.getByRole('group', { name: 'Panel layout' })
	.getByTitle(layouts[count], { exact: true })
const item = (page, index = 0) => page.locator('#inventory-rows [data-field=item]').nth(index)
const names = page => page.locator('#inventory-rows [data-field=item]').evaluateAll(nodes => nodes.map(node => node.value))
const orderTitle = client => client.locator('#order-title')
const columns = page => page.locator('thead th').evaluateAll(nodes => nodes.map(node => node.dataset.syncColumn))
const currentPlugins = view => view.locator('html').evaluate(
	html => new URL(html.ownerDocument.URL).searchParams.get('plugins')?.split(',')
)

test('the demo synchronises real input, rows, column movement and saved copies', async t => {
	const { browser, first, second, firstWire } = await openPair(t)

	await item(first).fill('Recycled printer paper')
	await eventually(async () => await item(second).inputValue() === 'Recycled printer paper', 'Text edit reaches the peer')
	await first.locator('[data-field=location]').first().selectOption('Finance')
	await first.locator('[data-field=ready]').first().uncheck()
	await eventually(async () => (await second.locator('[data-field=location]').first().inputValue() === 'Finance')
		&& !await second.locator('[data-field=ready]').first().isChecked(), 'Select and checkbox converge')

	const from = await second.locator('th[data-sync-column=item]').boundingBox()
	const to   = await second.locator('th[data-sync-column=location]').boundingBox()
	await second.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
	await second.mouse.down()
	await second.mouse.move(to.x + to.width * .7, to.y + to.height / 2, { steps: 12 })
	await second.mouse.up()
	await eventually(async () => (await columns(first))[0] === 'location', 'Columns move on the peer')
	assert.deepEqual(await columns(first), await columns(second))

	await first.getByRole('button', { name: 'Add item' }).click()
	await eventually(async () => (await names(second)).length === 4, 'Added row is materialised')
	await item(first, 3).fill('Document wallets')
	await eventually(async () => await item(second, 3).inputValue() === 'Document wallets', 'Added row values converge')

	const ids = await second.locator('#inventory-rows [data-field=item]').evaluateAll(nodes => nodes.map(node => node.id))
	assert.equal(new Set(ids).size, 4)
	const rows = first.locator('#inventory-rows tr')
	await rows.last().getByRole('button', { name: 'Move row up' }).click()
	await eventually(async () => (await names(second))[2] === 'Document wallets', 'Rows move on the peer')

	const savedURL = new URL(first.url())
	savedURL.searchParams.set('person', 'camille')
	savedURL.searchParams.set('saved', JSON.stringify(await rows.evaluateAll(elements => elements.map((row, index) => {
		const id = row.querySelector('input[type=hidden]').value || ('SAVED-' + index)
		return { id, ...Object.fromEntries([...row.querySelectorAll('[data-field]')].map(input =>
			[input.dataset.field, (input.type === 'checkbox') ? input.checked : input.value])) }
	}))))
	const saved = await browser.newPage()
	errorsIn(t, saved)
	await saved.goto(savedURL.href)
	await eventually(() => firstWire.some(message => message.transactions?.some(tx => tx.type === 'associate-rows')),
		'A saved row associates with the original UUID')
	assert.deepEqual(await names(saved), await names(first))
	await item(saved, 2).fill('Clear document wallets')
	await eventually(async () => await item(first, 2).inputValue() === 'Clear document wallets', 'Saved identity reaches UUID')
	await second.locator('#inventory-rows tr').nth(2).getByRole('button', { name: 'Remove row' }).click()
	await eventually(async () => ((await names(saved)).length === 3) && ((await names(first)).length === 3),
		'Removal reaches both aliases')
	assert.deepEqual(await names(saved), await names(first))

	const notes = client => client.locator('#delivery-notes [data-field=instruction]')
	const count = await notes(second).count()
	await first.locator('#add-delivery-note').click()
	await eventually(async () => (await notes(second).count()) === count + 1, 'The delivery instruction is added on the peer')
	await notes(first).last().fill('Call reception when the boxes arrive.')
	await eventually(
		async () => await notes(second).last().inputValue() === 'Call reception when the boxes arrive.',
		'Text edits also sync in the delivery instructions'
	)
})

test('the demo colours only the other client’s edits, including after reload', async t => {
	const paths = ['alex', 'sam'].map(person => '/client.html?person=' + person + '&plugins=fields,hilight')
	const { first, second } = await openPair(t, paths)
	const alex = orderTitle(first)
	const sam  = orderTitle(second)
	const tint = field => field.evaluate(control => control.style.backgroundColor)

	for (const [source, peer, title] of [[alex, sam, 'Alex’s request'], [sam, alex, 'Sam’s request']]) {
		await source.fill(title)
		await eventually(async () => (await peer.inputValue() === title) && Boolean(await tint(peer)),
			'The other client receives the new value and author tint')
		assert.equal(await tint(source), '')
	}

	await second.reload()
	await eventually(async () => await sam.inputValue() === 'Sam’s request', 'The edit is restored from history')
	assert.equal(await tint(sam), '')
})

test('a client with a shared configuration works on a narrow viewport', async t => {
	const { first, second } = await openPair(t, ['/client.html?person=alex&plugins=fields', '/client.html?person=sam'])
	await first.setViewportSize({ width: 390, height: 844 })
	await clientCode(first).click()
	assert.equal(await first.getByRole('heading', { name: 'Client code' }).count(), 1)
	const source     = first.locator('#source-code')
	const javascript = await source.innerText()
	const options    = [
		"  endpoint : 'ws://127.0.0.1:3001/@itrocks/sync',",
		"  session  : () => 'sync-example:supplies',",
		'  plugins  : [fields()]'
	].join('\n')
	assert.ok(javascript.includes(options))
	assert.doesNotMatch(javascript, /\b(?:collections|create|debounce|items|key|selector|server)\s*:/)
	await languageChoice(first, 'TS').click()
	const typescript = await source.innerText()
	assert.match(typescript, /import type/)
	assert.ok(typescript.includes(options))
	assert.doesNotMatch(typescript, /\b(?:collections|create|debounce|items|key|selector|server)\s*:/)
	await languageChoice(first, 'HTML').click()
	await eventually(async () => (await source.textContent()).includes('<!doctype html>'), 'HTML source loads')
	assert.match(await source.innerText(), /<form aria-label="Supplies request"/)
	assert.match(await source.innerText(), /<base href="http:\/\/127\.0\.0\.1:3001\/">/)
	assert.doesNotMatch(await source.innerText(), /<script>/)
	assert.match(await source.innerText(), /<link rel="stylesheet" href="\.\/demo\.css">/)
	assert.equal(await first.locator('#source-file').innerText(), 'index.html')
	assert.equal(await first.evaluate(() => localStorage.getItem('programmingLanguage')), 'html')
	assert.equal(await first.evaluate(() => document.documentElement.scrollWidth), 390)
	await languageChoice(first, 'JS').click()
	assert.equal(await first.locator('#source-file').innerText(), 'client.js')

	assert.equal(await first.locator('#order-collections').isVisible(), false)
	assert.equal(await second.locator('#order-collections').isVisible(), true)
	await orderTitle(first).fill('Stationery for finance')
	await first.locator('#needed-by').fill('2026-12-11')
	await first.locator('#order-department').selectOption('Finance')
	await first.locator('#order-notes').fill('Leave the delivery at reception.')
	await eventually(async () => {
		const values = await Promise.all(
			['#order-title', '#needed-by', '#order-department', '#order-notes'].map(field => second.locator(field).inputValue())
		)
		return JSON.stringify(values) === JSON.stringify([
			'Stationery for finance', '2026-12-11', 'Finance', 'Leave the delivery at reception.'
		])
	}, 'The ordinary fields sync independently while the collections are hidden')
	assert.equal((await names(second)).length, 3)
})

test('the dashboard opens with two clients in three panels and can switch to a four-panel grid', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	await page.goto(url + '/demo/')

	const tabs   = page.getByRole('tab')
	const first  = page.frameLocator('iframe[title="Client 1"]')
	const second = page.frameLocator('iframe[title="Client 2"]')
	const third  = page.frameLocator('iframe[title="Client 3"]')
	const server = page.frameLocator('iframe[title="Server"]')
	assert.deepEqual((await tabs.allTextContents()).map(label => label.trim()), ['Server', 'Client 1', 'Client 2'])
	assert.equal(await page.getByRole('radio', { name: layouts.side, checked: true }).count(), 1)
	const positions = new URL(page.url()).searchParams
	assert.deepEqual(['layout', 'c1', 'c2', 's'].map(key => positions.get(key)), ['side', '1', '2', '3'])
	await page.reload()
	await Promise.all([first, second].map(client => client.getByRole('form', { name: 'Supplies request' }).waitFor()))
	await server.getByRole('heading', { name: 'WebSocket server' }).waitFor()
	const chart = server.locator('#server-traffic[open]').getByRole('img', { name: 'WebSocket server and connected clients' })
	await chart.getByText('Sam Rivera').waitFor()
	for (const width of [390, 1200]) {
		await page.setViewportSize({ width, height: 900 })
		const top = await page.locator('#client-1').boundingBox()
		const bottom = await page.locator('#client-2').boundingBox()
		const right = await page.locator('#server').boundingBox()
		assert.equal(top.x, bottom.x)
		assert.equal(top.y, right.y)
		assert.equal(bottom.y + bottom.height, right.y + right.height)
		assert.equal(Math.round(bottom.y - top.y - top.height), 1)
		assert.equal(Math.round(right.x - top.x - top.width), 1)
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
	}
	const pluginTree = page.locator('main.dashboard aside.plugins')
	assert.equal(await pluginTree.count(), 1)
	assert.ok((await pluginTree.boundingBox()).x < (await page.getByRole('tablist').boundingBox()).x)
	const groups = await pluginTree.locator('#plugin-options').locator('h3, .plugin-name').evaluateAll(nodes => {
		const groups = []
		for (const node of nodes) {
			if (node.matches('h3')) {
				groups.push({ title: node.textContent, names: [] })
			}
			else {
				groups.at(-1).names.push(node.textContent)
			}
		}
		return groups
	})
	assert.deepEqual(groups.map(({ title }) => title), ['Presence', 'Field editing', 'Collections'])
	assert.deepEqual(groups.find(({ title }) => title === 'Field editing').names, ['fields', 'hilight'])
	for (const { names } of groups) {
		assert.ok(names.length)
		assert.deepEqual(names, [...names].sort((first, second) => first.localeCompare(second)))
	}
	assert.equal(await first.locator('#toggle-plugins').count(), 0)
	assert.equal(await second.locator('#toggle-plugins').count(), 0)
	assert.equal(await server.locator('#toggle-plugins').count(), 0)
	assert.equal(await page.getByRole('tab', { name: 'Client 1', selected: true }).count(), 1)
	await layoutChoice(page, 1).click()
	assert.equal(await second.getByRole('form', { name: 'Supplies request' }).isVisible(), false)

	await page.getByRole('tab', { name: 'Client 2' }).click()
	await second.getByRole('form', { name: 'Supplies request' }).waitFor()
	await page.getByRole('tab', { name: 'Client 2' }).press('Home')
	await server.getByRole('heading', { name: 'WebSocket server' }).waitFor()
	await eventually(
		async () => (await server.locator('#server-connections').innerText()).startsWith('2 connected clients'),
		'The server reports both initial clients even when their tabs are hidden'
	)
	assert.equal(await server.locator('#server-clients').textContent(), 'Alex Morgan, Sam Rivera')
	assert.equal(await server.locator('#server-start').isVisible(), false)
	await server.locator('summary').filter({ hasText: 'Server code' }).click()
	const source   = server.locator('#source-code')
	const language = server.getByRole('switch', { name: 'Show TypeScript' })
	for (const [label, adapter, type] of [
		['Standalone', 'standalone', 'ListenOptions'],
		['Fastify', 'fastify', 'FastifySyncOptions'],
		['Express', 'express', 'ExpressSyncOptions']
	]) {
		await server.getByText(label, { exact: true }).click()
		assert.equal(await server.getByRole('radio', { name: label }).isChecked(), true)
		assert.match(await source.innerText(), new RegExp('@itrocks/sync/' + adapter))
		assert.doesNotMatch(await source.innerText(), /import type/)
		await language.click()
		assert.match(await source.innerText(), new RegExp('import type \\{ ' + type + ' \\}'))
		await language.click()
	}
	await language.click()
	await server.getByRole('radio', { name: 'Express' }).press('ArrowRight')
	assert.equal(await server.getByRole('radio', { name: 'Standalone' }).isChecked(), true)
	assert.match(await source.innerText(), /import type \{ ListenOptions \}/)
	await server.locator('.code-example > summary').click()

	await layoutChoice(page, 4).click()
	await page.getByRole('button', { name: 'Add client' }).click()
	await third.getByRole('form', { name: 'Supplies request' }).waitFor()

	for (const width of [1200, 390]) {
		await page.setViewportSize({ width, height: 900 })
		const visibleFrames = ['Client 1', 'Client 2', 'Client 3', 'Server'].map(title =>
			page.locator('iframe[title="' + title + '"]'))
		const [topLeft, topRight, bottomLeft, bottomRight] = await Promise.all(
			visibleFrames.map(frame => frame.boundingBox())
		)
		assert.equal(topLeft.y, topRight.y)
		assert.equal(bottomLeft.y, bottomRight.y)
		assert.equal(topLeft.x, bottomLeft.x)
		assert.equal(topRight.x, bottomRight.x)
		assert.ok((topLeft.x < topRight.x) && (topLeft.y < bottomLeft.y),
			JSON.stringify({ width, topLeft, topRight, bottomLeft, bottomRight }))
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
	}
	await eventually(
		async () => (await server.locator('#server-connections').innerText()).startsWith('3 connected clients'),
		'The third client joins the same server session'
	)
	await page.getByRole('tab', { name: 'Server' }).click()
	await layoutChoice(page, 1).click()
	assert.equal(await page.getByRole('tab', { selected: true }).innerText(), 'Server')
	assert.equal(await page.locator('#client-3').isVisible(), false)
	await layoutChoice(page, 3).click()
	assert.equal(await page.locator('#client-1').getAttribute('data-grid-slot'), '0')
	assert.equal(await page.locator('#client-2').getAttribute('data-grid-slot'), '1')
	assert.equal(await page.locator('#server').getAttribute('data-grid-slot'), '2')
	assert.equal(await page.locator('#client-3').isVisible(), false)
	const wide = await page.locator('#client-1').boundingBox()
	const left = await page.locator('#client-2').boundingBox()
	const right = await page.locator('#server').boundingBox()
	assert.equal(wide.x, left.x)
	assert.equal(wide.x + wide.width, right.x + right.width)
	assert.equal(left.y, right.y)
	assert.equal(Math.round(left.y - wide.y - wide.height), 1)
	await layoutChoice(page, 'side').click()
	assert.equal(new URL(page.url()).searchParams.get('layout'), 'side')
	const settings = page.getByText('Show plugin settings', { exact: true })
	assert.equal(await pluginTree.locator('#toggle-plugins').isVisible(), false)
	await settings.click()
	assert.equal(await pluginTree.locator('#toggle-plugins').isVisible(), true)
})

test('the grid swaps or replaces live clients in the last focused quadrant', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	await page.goto(url + '/?layout=grid&clients=3')

	const add = page.getByRole('button', { name: 'Add client' })
	const grid = page.getByRole('radio', { name: 'Grid view' })
	const tab = client => page.getByRole('tab', { name: 'Client ' + client, exact: true })
	const frame = client => page.frameLocator('iframe[title="Client ' + client + '"]')
	const title = client => orderTitle(frame(client))
	const placements = () => page.locator('section[data-grid-slot]:not([hidden])').evaluateAll(panels =>
		Object.fromEntries(panels.map(panel => [panel.dataset.gridSlot, panel.id]))
	)
	const active = () => page.locator('section[data-grid-active]').getAttribute('id')

	await tab(2).click()
	const initial = { 0: 'client-1', 1: 'client-2', 2: 'client-3', 3: 'server' }
	assert.deepEqual(await placements(), initial)
	assert.equal(await active(), 'client-2')

	await add.click()
	await add.click()
	assert.deepEqual(await placements(), initial)
	assert.equal(await page.locator('#client-4').isVisible(), false)
	assert.equal(await page.locator('#client-5').isVisible(), false)
	assert.equal(await add.isEnabled(), true)
	await eventually(async () => {
		const status = await page.frameLocator('iframe[title="Server"]').locator('#server-connections').innerText()
		return status.startsWith('5 connected clients')
	}, 'Clients four and five connect while outside the grid')
	for (const client of [1, 4]) {
		await frame(client).locator('html').evaluate(root => { root.dataset.originalDocument = 'true' })
	}

	await title(1).click()
	await eventually(async () => (await active()) === 'client-1', 'Clicking inside the iframe focuses its quadrant')
	await title(1).fill('Quarterly stationery order')
	await eventually(
		async () => await title(4).inputValue() === 'Quarterly stationery order',
		'A hidden client still receives data'
	)
	await tab(4).click()
	assert.deepEqual(await placements(), { ...initial, 0: 'client-4' })
	assert.equal(await page.locator('#client-1').isVisible(), false)

	await tab(2).click()
	assert.deepEqual(await placements(), { ...initial, 0: 'client-2', 1: 'client-4' })
	assert.equal(await frame(4).locator('html').getAttribute('data-original-document'), 'true')

	await title(3).click()
	await eventually(async () => (await active()) === 'client-3', 'Focus moves to the bottom-left quadrant')
	await tab(5).click()
	const updated = { 0: 'client-2', 1: 'client-4', 2: 'client-5', 3: 'server' }
	assert.deepEqual(await placements(), updated)
	assert.equal(await page.locator('#client-3').isVisible(), false)
	assert.equal(await grid.isChecked(), true)

	await layoutChoice(page, 1).click()
	await tab(1).click()
	assert.equal(await frame(1).locator('html').getAttribute('data-original-document'), 'true')
	assert.equal(await title(1).inputValue(), 'Quarterly stationery order')
	await layoutChoice(page, 4).click()
	assert.deepEqual(await placements(), updated)
})

test('empty panels can be selected and assigned after loading each layout', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	const empty = number => page.getByRole('button', { name: 'Select empty panel ' + number })
	const tab = name => page.getByRole('tab', { name, exact: true })
	const position = name => new URL(page.url()).searchParams.get(name)

	await page.goto(base + '/?layout=grid&c1=1&c2=2&c3=&s=4')
	const first = await page.locator('#client-1').boundingBox()
	const second = await page.locator('#client-2').boundingBox()
	const third = await empty(3).boundingBox()
	assert.equal(Math.round(second.x - (first.x + first.width)), 1)
	assert.equal(Math.round(third.y - (first.y + first.height)), 1)
	const border = await page.locator('#panels').evaluate(panels => {
		const style = getComputedStyle(panels)
		return { width: style.borderTopWidth, radius: parseFloat(style.borderTopLeftRadius) }
	})
	assert.equal(border.width, '1px')
	assert.ok(border.radius > 0)
	const corner = border.radius - parseFloat(border.width)
	const rounding = panel => panel.evaluate(element => {
		const style = getComputedStyle(element, '::after')
		return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius,
			style.borderBottomLeftRadius].map(parseFloat)
	})
	assert.deepEqual(await rounding(page.locator('#client-1')), [corner, 0, 0, 0])
	await page.locator('#client-2 > header').click()
	assert.deepEqual(await rounding(page.locator('#client-2')), [0, corner, 0, 0])
	await page.locator('#server > header').click()
	assert.deepEqual(await rounding(page.locator('#server')), [0, 0, corner, 0])
	await empty(3).click()
	assert.equal(await empty(3).getAttribute('aria-pressed'), 'true')
	assert.deepEqual(await rounding(empty(3)), [0, 0, 0, corner])
	assert.match(await empty(3).evaluate(panel => getComputedStyle(panel, '::after').boxShadow), /inset/)
	await tab('Client 2').click()
	assert.equal(position('c2'), '3')
	assert.match(await page.locator('#client-2').evaluate(panel => getComputedStyle(panel, '::after').boxShadow), /inset/)
	await empty(2).click()
	await tab('Client 3').click()
	assert.equal(position('c3'), '2')

	await page.goto(base + '/?layout=stack&c1=1&c2=&s=')
	const top = await page.locator('#client-1').boundingBox()
	const bottom = await empty(2).boundingBox()
	assert.equal(Math.round(bottom.y - (top.y + top.height)), 1)
	assert.equal(bottom.width, top.width)
	await empty(2).click()
	assert.deepEqual(await rounding(empty(2)), [0, 0, corner, corner])
	await tab('Server').click()
	assert.equal(position('s'), '2')

	await page.goto(base + '/?layout=trio&c1=1&c2=&s=3')
	await page.locator('#client-1 > header').click()
	assert.deepEqual(await rounding(page.locator('#client-1')), [corner, corner, 0, 0])
	await empty(2).click()
	assert.deepEqual(await rounding(empty(2)), [0, 0, 0, corner])
	await tab('Client 2').click()
	assert.equal(position('c2'), '2')
	await page.locator('#server > header').click()
	assert.deepEqual(await rounding(page.locator('#server')), [0, 0, corner, 0])

	await page.goto(base + '/?layout=side&c1=1&c2=&s=3')
	await page.locator('#client-1 > header').click()
	assert.deepEqual(await rounding(page.locator('#client-1')), [corner, 0, 0, 0])
	await empty(2).click()
	assert.deepEqual(await rounding(empty(2)), [0, 0, 0, corner])
	await tab('Client 2').click()
	assert.equal(position('c2'), '2')
	await page.locator('#server > header').click()
	assert.deepEqual(await rounding(page.locator('#server')), [0, corner, corner, 0])

	await page.goto(base + '/?layout=plain&c1=&s=')
	await empty(1).click()
	assert.deepEqual(await rounding(empty(1)), [corner, corner, corner, corner])
	await tab('Client 1').click()
	assert.equal(position('c1'), '1')
	assert.equal(await empty(1).isVisible(), false)
})

test('adding a client uses grid slots left vacant by closed and detached clients', async t => {
	const browser = await openBrowser(t)
	const base    = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	await page.goto(base + '/?layout=grid&clients=3')
	const add = page.getByRole('button', { name: 'Add client' })
	await page.getByRole('button', { name: 'Close Client 1' }).click()
	await page.getByRole('tab', { name: 'Client 1', exact: true }).waitFor({ state: 'detached' })
	const popupEvent = page.waitForEvent('popup')
	await page.getByRole('button', { name: 'Open Client 2 in new window' }).click()
	const popup = await popupEvent
	errorsIn(t, popup)
	await page.locator('#client-2').getByRole('button', { name: 'Bring back here' }).waitFor()
	await add.click()
	assert.equal(await page.locator('#client-1').getAttribute('data-grid-slot'), '0')
	await add.click()
	assert.equal(await page.locator('#client-4').getAttribute('data-grid-slot'), '1')
	assert.deepEqual(await page.getByRole('tab').allTextContents().then(labels => labels.map(label => label.trim())),
		['Server', 'Client 1', 'Client 2', 'Client 3', 'Client 4'])
	assert.equal(await page.locator('#client-2').isVisible(), false)
	assert.equal(await orderTitle(popup).isVisible(), true)
})

test('copied layouts omit closed clients and restore the remaining numbers, including an empty client list', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const context = await browser.newContext()
	await context.addInitScript(() => {
		Object.defineProperty(navigator, 'clipboard', { value: {
			async writeText(text) { window.demoLink = text }
		} })
	})
	const page = await context.newPage()
	const restored = await context.newPage()
	errorsIn(t, page, restored)
	await page.goto(base + '/?layout=grid&clients=3')
	const copiedLink = async () => {
		await page.getByRole('button', { name: 'Copy demo link to clipboard' }).click()
		return new URL(await page.evaluate(() => window.demoLink))
	}
	await page.getByRole('button', { name: 'Close Client 2' }).click()
	await page.getByRole('tab', { name: 'Client 2', exact: true }).waitFor({ state: 'detached' })
	assert.equal(new URL(page.url()).searchParams.has('c2'), false)
	const sparse = await copiedLink()
	assert.equal(sparse.searchParams.has('c2'), false)
	assert.equal(sparse.searchParams.has('w2'), false)
	await restored.goto(sparse.href)
	const tabs = async () => (await restored.getByRole('tab').allTextContents()).map(label => label.trim())
	assert.deepEqual(await tabs(), ['Server', 'Client 1', 'Client 3'])
	assert.equal(await restored.locator('#client-3').getAttribute('data-grid-slot'), '2')
	await restored.getByRole('button', { name: 'Select empty panel 2' }).waitFor()

	await page.getByRole('button', { name: 'Close Client 3' }).click()
	await page.getByRole('tab', { name: 'Client 3', exact: true }).waitFor({ state: 'detached' })
	await page.getByRole('tab', { name: 'Client 1', exact: true }).click()
	await layoutChoice(page, 1).click()
	await page.getByRole('button', { name: 'Close Client 1' }).click()
	await page.getByRole('button', { name: 'Select empty panel 1' }).waitFor()
	const empty = await copiedLink()
	assert.deepEqual([...empty.searchParams.keys()].sort(), ['layout', 'plugins', 's'])
	await restored.goto(empty.href)
	assert.deepEqual(await tabs(), ['Server'])
	await restored.getByRole('button', { name: 'Select empty panel 1' }).waitFor()
	await restored.getByRole('button', { name: 'Add client' }).click()
	assert.deepEqual(await tabs(), ['Server', 'Client 1'])
	assert.equal(new URL(restored.url()).searchParams.get('c1'), '1')
})

test('a double click or long press closes all clients and leaves the server view in place', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const page = await browser.newPage()
	errorsIn(t, page)
	await page.goto(base)
	const opened = page.waitForEvent('popup')
	await page.getByRole('button', { name: 'Open Client 2 in new window' }).click()
	const popup = await opened
	await page.getByRole('button', { name: 'Bring back here' }).waitFor()
	const dialog = page.getByRole('dialog', { name: 'Close all clients?' })
	await page.getByRole('button', { name: 'Close Client 1' }).dblclick()
	await dialog.getByRole('button', { name: 'Cancel' }).click()
	await dialog.waitFor({ state: 'hidden' })
	assert.equal(await page.getByRole('tab').count(), 3)
	assert.equal(popup.isClosed(), false)

	const source = await page.locator('#server iframe').getAttribute('src')
	const box = await page.getByRole('button', { name: 'Close Server' }).boundingBox()
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
	await page.mouse.down()
	await dialog.waitFor()
	await page.mouse.up()
	await dialog.getByRole('button', { name: 'Close all' }).click()
	await eventually(async () => popup.isClosed() && ((await page.getByRole('tab').count()) === 1),
		'All clients and their detached window are closed')
	assert.equal(await page.locator('#server iframe').getAttribute('src'), source)
	assert.equal(new URL(page.url()).searchParams.get('s'), '3')
	assert.equal([...new URL(page.url()).searchParams.keys()].some(key => /^(?:c|w)\d+$/.test(key)), false)
	await page.frameLocator('#server iframe').getByRole('heading', { name: 'WebSocket server' }).waitFor()
	await page.getByRole('button', { name: 'Add client' }).click()
	const detached = page.waitForEvent('popup')
	await page.getByRole('button', { name: 'Open Server in new window' }).click()
	const server = await detached
	errorsIn(t, server)
	await server.getByRole('heading', { name: 'WebSocket server' }).waitFor()
	await page.getByRole('button', { name: 'Close Client 1' }).dblclick()
	await dialog.getByRole('button', { name: 'Close all' }).click()
	await page.getByRole('tab', { name: 'Client 1', exact: true }).waitFor({ state: 'detached' })
	assert.equal(server.isClosed(), false)
	assert.equal(new URL(page.url()).searchParams.has('ws'), true)
})

test('the open button groups only hidden clients in one tabbed window after confirmation', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const page = await browser.newPage()
	errorsIn(t, page)
	await page.goto(base + '/?layout=stack&c1=1&c2=2&c3=&c4=&c5=&s=')
	const opened = page.waitForEvent('popup')
	const open = number => page.getByRole('button', { name: 'Open Client ' + number + ' in new window' })
	await open(2).click()
	const detached = await opened
	await page.getByRole('button', { name: 'Bring back here' }).waitFor()
	const dialog = page.getByRole('dialog', { name: 'Open hidden clients?' })

	const box = await open(1).boundingBox()
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
	await page.mouse.down()
	await dialog.waitFor()
	await page.mouse.up()
	await dialog.getByRole('button', { name: 'Cancel' }).click()
	assert.equal(page.context().pages().length, 2)

	await open(1).dblclick()
	const grouped = page.waitForEvent('popup')
	await dialog.getByRole('button', { name: 'Open clients' }).click()
	const popup = await grouped
	errorsIn(t, popup)
	const clients = popup.getByRole('tablist', { name: 'Clients' })
	await clients.getByRole('tab', { name: 'Client 3', selected: true }).waitFor()
	assert.deepEqual(await clients.getByRole('tab').allTextContents(), ['Client 3', 'Client 4', 'Client 5'])
	assert.equal(page.context().pages().length, 3)
	await clients.getByRole('tab', { name: 'Client 4', exact: true }).click()
	const fourth = popup.frameLocator('iframe[title="Client 4"]')
	await fourth.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' })
	await orderTitle(fourth).fill('Edited in the tabbed window')
	const first = page.frameLocator('iframe[title="Client 1"]')
	await eventually(async () => await orderTitle(first).inputValue() === 'Edited in the tabbed window',
		'The grouped client shares the collaboration room')
	await page.getByRole('tab', { name: 'Client 4', exact: true }).click()
	await page.locator('#client-4').getByRole('button', { name: 'Bring back here' }).click()
	await open(4).waitFor()
	assert.deepEqual(await clients.getByRole('tab').allTextContents(), ['Client 3', 'Client 5'])
	await popup.close()
	await page.getByRole('tab', { name: 'Client 5', exact: true }).waitFor({ state: 'detached' })
	assert.equal(await page.getByRole('tab', { name: 'Client 3', exact: true }).count(), 0)
	assert.equal(detached.isClosed(), false)
})

test('a client can move to another window and return while fresh dashboards stay independent', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const context = await browser.newContext({ viewport: { width: 1200, height: 900 } })
	const page    = await context.newPage()
	const fresh   = await context.newPage()
	errorsIn(t, page, fresh)
	await Promise.all([page.goto(url), fresh.goto(url)])
	assert.notEqual(new URL(page.url()).searchParams.get('room'), new URL(fresh.url()).searchParams.get('room'))

	const first      = page.frameLocator('iframe[title="Client 1"]')
	const second     = page.frameLocator('iframe[title="Client 2"]')
	const isolated   = fresh.frameLocator('iframe[title="Client 1"]')
	const panel      = page.locator('#client-2')
	const server     = page.frameLocator('iframe[title="Server"]')
	const openWindow = panel.getByRole('button', { name: 'Open Client 2 in new window' })

	await Promise.all([
		first.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' }),
		second.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' }),
		isolated.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' })
	])
	await item(first).fill('Heavyweight printer paper')
	await eventually(async () => await item(second).inputValue() === 'Heavyweight printer paper', 'Both clients sync')
	assert.equal(await item(isolated).inputValue(), 'A4 printer paper')

	const opened = page.waitForEvent('popup')
	await openWindow.click()
	const popup = await opened
	errorsIn(t, popup)
	if (browser.browserType().name() === 'chromium') {
		const [from, to] = await Promise.all([page, popup].map(async target => {
			const session = await context.newCDPSession(target)
			const { windowId } = await session.send('Browser.getWindowForTarget')
			await session.detach()
			return windowId
		}))
		assert.notEqual(from, to, 'The client opens in a separate browser window')
	}
	await popup.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' })
	await panel.getByRole('button', { name: 'Bring back here' }).waitFor()
	assert.equal(await popup.locator('[data-close]').count(), 0)
	assert.equal(await panel.getByRole('button', { name: 'Close Client 2' }).isVisible(), false)
	assert.equal(await page.locator('#client-2 iframe').isVisible(), false)
	assert.equal(new URL(popup.url()).searchParams.get('room'), new URL(page.url()).searchParams.get('room'))
	assert.equal(await popup.locator('#toggle-plugins').count(), 0)
	const joined = await browser.newPage()
	errorsIn(t, joined)
	await joined.goto(url + '/?room=' + new URL(page.url()).searchParams.get('room'))
	const joinedClient = joined.frameLocator('iframe[title="Client 1"]')
	await joinedClient.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' })
	await clientCode(popup).click()
	await languageChoice(popup, 'TS').click()
	await eventually(async () => (await Promise.all([first, isolated].map(client =>
		typeScriptChoice(client).isChecked()))).every(Boolean),
		'TypeScript reaches the dashboard and the other room in the same browser')
	assert.equal(await typeScriptChoice(joinedClient).isChecked(), false)
	assert.equal(await page.evaluate(() => localStorage.getItem('programmingLanguage')), 'ts')
	assert.equal(new URL(popup.url()).searchParams.has('lang'), false)
	await joined.close()

	await page.locator('[data-plugin=focus]').uncheck()
	await eventually(async () => (await Promise.all([first, popup].map(currentPlugins))).every(
		plugins => plugins?.includes('fields') && !plugins.includes('focus')
	), 'A change in the shared settings reaches embedded and detached clients')
	await eventually(async () => await item(popup).inputValue() === 'Heavyweight printer paper', 'The window loads the session')
	await item(popup).fill('Heavyweight recycled paper')
	await eventually(async () => await item(first).inputValue() === 'Heavyweight recycled paper', 'The window still edits')

	await panel.getByRole('button', { name: 'Bring back here' }).click()
	await openWindow.waitFor()
	assert.equal(popup.isClosed(), true)
	assert.equal((await currentPlugins(second)).includes('focus'), false)
	await eventually(
		async () => await item(second).inputValue() === 'Heavyweight recycled paper',
		'The returned client keeps the shared edits'
	)
	await eventually(
		async () => (await server.locator('#server-connections').innerText()).startsWith('2 connected clients'),
		'The server sees only one connection per client after the move'
	)
	assert.equal(await item(isolated).inputValue(), 'A4 printer paper')

	const openAgain = page.waitForEvent('popup')
	await openWindow.click()
	const detached = await openAgain
	await panel.getByRole('button', { name: 'Bring back here' }).waitFor()
	await detached.close()
	await page.getByRole('tab', { name: 'Client 2', exact: true }).waitFor({ state: 'detached' })
	assert.equal(await panel.count(), 0)
	assert.equal(new URL(page.url()).searchParams.has('w2'), false)
	assert.equal(new URL(page.url()).searchParams.has('c2'), false)
	await orderTitle(first).click()
	await eventually(() => page.locator('#client-1').getAttribute('data-grid-active').then(value => value !== null),
		'The first panel has focus')
	const empty = page.getByRole('button', { name: 'Select empty panel 2' })
	await empty.click({ position: { x: 50, y: 80 } })
	assert.equal(await empty.getAttribute('aria-pressed'), 'true')
	await eventually(async () => (await server.locator('#server-connections').innerText()).startsWith('1 connected client'),
		'Closing the window disconnects the client')
	assert.equal(await server.locator('#server-clients').textContent(), 'Alex Morgan')
	await page.getByRole('button', { name: 'Add client' }).click()
	await second.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' })
	assert.equal(await item(second).inputValue(), 'Heavyweight recycled paper')
})

test('the dashboard URL and copied link preserve panels, windows and open sections', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const context = await browser.newContext({ viewport: { width: 1200, height: 900 } })
	await context.addInitScript(() => {
		Object.defineProperty(navigator, 'clipboard', { value: {
			async writeText(text) { window.demoLink = text }
		} })
	})
	const page = await context.newPage()
	const restored = await context.newPage()
	errorsIn(t, page, restored)
	await restored.addInitScript(() => {
		const open = window.open.bind(window)
		window.open = (...args) => navigator.userActivation.isActive ? open(...args) : null
	})
	await page.goto(base + '/?clients=8&plugins=fields')
	const share = page.getByRole('button', { name: 'Copy demo link to clipboard' })
	const tab = number => page.getByRole('tab', { name: 'Client ' + number, exact: true })
	const first = page.frameLocator('iframe[title="Client 1"]')
	const second = page.frameLocator('iframe[title="Client 2"]')
	const server = page.frameLocator('iframe[title="Server"]')
	const sectionSettings = url => [...new URL(url).searchParams].filter(([key]) => /^(?:stp|slp|scp|cp\d+)$/.test(key))
	assert.equal(await page.getByRole('heading', { name: 'sync', exact: true }).getByRole('link').getAttribute('href'),
		'https://www.npmjs.com/package/@itrocks/sync')
	assert.equal(await page.locator('main.dashboard').evaluate(element => getComputedStyle(element).padding), '10px')
	assert.equal(await page.getByRole('tablist').evaluate(element => getComputedStyle(element).gap), '0px')
	assert.equal(await page.getByText('Edit a field in one client and check the others.').count(), 0)
	assert.equal(await first.getByRole('button', { name: 'Copy demo link to clipboard' }).count(), 0)
	await server.locator('#server-traffic[open]').waitFor()
	assert.equal(await server.locator('#server-log[open]').count(), 0)
	assert.equal(await server.locator('.code-example[open]').count(), 0)
	assert.deepEqual(sectionSettings(page.url()), [])
	await server.locator('#server-traffic > summary').click()
	await server.locator('#server-log > summary').click()
	await server.locator('.code-example > summary').click()
	await eventually(() => {
		const params = new URL(page.url()).searchParams
		return (params.get('stp') === '0') && (params.get('slp') === '1') && (params.get('scp') === '1')
	}, 'The server sections are saved in the dashboard URL')
	await layoutChoice(page, 2).click()
	assert.equal(await page.getByRole('radio', { name: 'Stacked view' }).isChecked(), true)
	for (const width of [1200, 390]) {
		await page.setViewportSize({ width, height: 900 })
		const top = await page.locator('#client-1').boundingBox()
		const bottom = await page.locator('#client-2').boundingBox()
		assert.equal(top.x, bottom.x)
		assert.equal(top.width, bottom.width)
		assert.ok(bottom.y > top.y + top.height)
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
	}
	await page.setViewportSize({ width: 1200, height: 900 })
	await clientCode(first).click()
	await eventually(() => new URL(page.url()).searchParams.get('cp1') === '1', 'Client code is saved in the dashboard URL')
	await languageChoice(first, 'TS').click()
	await eventually(() => typeScriptChoice(second).isChecked(),
		'TypeScript is shared between embedded clients')
	await tab(2).click()
	await tab(7).click()
	const seventh = page.locator('#client-7')
	const popupEvent = page.waitForEvent('popup')
	await seventh.getByRole('button', { name: 'Open Client 7 in new window' }).click()
	const popup = await popupEvent
	errorsIn(t, popup)
	await seventh.getByRole('button', { name: 'Bring back here' }).waitFor()
	assert.equal(await typeScriptChoice(popup).isChecked(), true)
	await clientCode(popup).click()
	await eventually(() => new URL(page.url()).searchParams.get('cp7') === '1',
		'Client code opened in another window is saved too')
	await share.click()
	await page.getByText('Copied', { exact: true }).waitFor()
	const copied = new URL(await page.evaluate(() => window.demoLink))
	assert.equal(copied.searchParams.has('room'), false)
	assert.match(copied.search, /&w7(?:&|$)/)
	assert.deepEqual(Object.fromEntries(copied.searchParams), {
		layout: 'stack', plugins: 'fields',
		s: '', scp: '1', slp: '1', stp: '0',
		c1: '1', cp1: '1', c2: '', c3: '', c4: '', c5: '', c6: '', w7: '', cp7: '1', c8: ''
	})
	const current = new URL(page.url())
	assert.ok(current.searchParams.has('room'))
	current.searchParams.delete('room')
	assert.deepEqual(Object.fromEntries(current.searchParams), Object.fromEntries(copied.searchParams))
	await layoutChoice(page, 1).click()
	await tab(1).click()
	await share.click()
	const single = new URL(await page.evaluate(() => window.demoLink))
	assert.equal(single.searchParams.get('layout'), 'plain')
	assert.equal(single.searchParams.get('c1'), '1')
	await layoutChoice(page, 4).click()
	await share.click()
	const grid = new URL(await page.evaluate(() => window.demoLink))
	assert.equal(grid.searchParams.get('layout'), 'grid')
	assert.equal(grid.searchParams.get('c2'), '2')
	assert.equal(grid.searchParams.get('s'), '4')
	await restored.goto(copied.href)
	assert.notEqual(new URL(restored.url()).searchParams.get('room'), new URL(page.url()).searchParams.get('room'))
	assert.equal(await restored.getByRole('tab').count(), 9)
	assert.equal(await restored.getByRole('radio', { name: 'Stacked view', checked: true }).count(), 1)
	assert.equal(await restored.locator('#client-1').isVisible(), true)
	assert.equal(await restored.locator('#client-8').isVisible(), false)
	assert.equal(await restored.locator('[data-plugin=fields]').isChecked(), true)
	assert.equal(await restored.locator('[data-plugin=focus]').isChecked(), false)
	await eventually(() => typeScriptChoice(restored.frameLocator('iframe[title="Client 1"]')).isChecked(),
		'The restored client uses the remembered language')
	assert.equal(await restored.frameLocator('iframe[title="Client 1"]').locator('.code-example[open]').count(), 1)
	const restoredEvent = restored.waitForEvent('popup')
	await restored.getByRole('button', { name: 'Open saved windows' }).click()
	const newWindow = await restoredEvent
	errorsIn(t, newWindow)
	assert.equal(new URL(newWindow.url()).searchParams.get('client'), 'Client 7')
	await eventually(() => typeScriptChoice(newWindow).isChecked(), 'The restored window uses the remembered language')
	assert.equal(await newWindow.locator('.code-example[open]').count(), 1)

	await clientCode(restored.frameLocator('iframe[title="Client 1"]')).click()
	await clientCode(newWindow).click()
	await restored.getByRole('tab', { name: 'Server', exact: true }).click()
	const restoredServer = restored.frameLocator('iframe[title="Server"]')
	await restoredServer.locator('.code-example[open]').waitFor()
	assert.equal(await restoredServer.locator('#server-log[open]').count(), 1)
	assert.equal(await restoredServer.locator('#server-traffic[open]').count(), 0)
	await restoredServer.locator('.code-example > summary').click()
	await restoredServer.locator('#server-log > summary').click()
	await restoredServer.locator('#server-traffic > summary').click()
	await eventually(() => !sectionSettings(restored.url()).length, 'Returning to the defaults removes the parameters')
	await restored.getByRole('button', { name: 'Copy demo link to clipboard' }).click()
	assert.deepEqual(sectionSettings(await restored.evaluate(() => window.demoLink)), [])
})

test('network cuts close real WebSockets, mark their source and replay offline changes', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	const outside = await browser.newPage()
	errorsIn(t, page, outside)
	await Promise.all([page.goto(base + '/?c1=1&c2=2&s=4'), outside.goto(base + '/client.html?person=camille')])

	const first = page.frameLocator('iframe[title="Client 1"]')
	const second = page.frameLocator('iframe[title="Client 2"]')
	const server = page.frameLocator('iframe[title="Server"]')
	const chart = server.locator('.traffic-diagram')
	const clientNetwork = page.getByRole('button', { name: 'Client 1 network' })
	const serverNetwork = page.getByRole('button', { name: 'Server network' })
	const clientRoute = chart.locator('[data-client]').filter({ hasText: 'Alex Morgan' })
	await chart.getByText('Sam Rivera').waitFor()
	await clientRoute.locator('.traffic-client tspan').last().waitFor()
	assert.deepEqual((await clientRoute.locator('.traffic-client tspan').allTextContents()).map(name => name.trim()),
		['Alex', 'Morgan'])
	const detach = page.getByRole('button', { name: 'Open Client 1 in new window' })
	assert.ok((await clientNetwork.boundingBox()).x < (await detach.boundingBox()).x)
	const background = () => clientNetwork.evaluate(button => getComputedStyle(button).backgroundColor)
	const onlineBackground = await background()

	await clientNetwork.click()
	assert.equal(await clientNetwork.getAttribute('aria-pressed'), 'false')
	assert.notEqual(await background(), onlineBackground)
	await clientNetwork.locator('.network-cross').waitFor()
	await clientRoute.locator('.traffic-cut-client').waitFor()
	assert.equal(await clientRoute.locator('.traffic-cut-server').isVisible(), false)
	await server.getByText('1 connected client', { exact: true }).waitFor()
	await orderTitle(first).fill('Updated while this client was offline')
	assert.notEqual(await orderTitle(second).inputValue(), 'Updated while this client was offline')

	await clientNetwork.click()
	await clientRoute.locator('.traffic-cut-client').waitFor({ state: 'hidden' })
	await eventually(async () => (await orderTitle(second).inputValue()) === 'Updated while this client was offline',
		'A client publishes its offline edit after its network is restored')

	await serverNetwork.click()
	assert.equal(await serverNetwork.getAttribute('aria-pressed'), 'false')
	await eventually(async () => (await chart.locator('.traffic-cut-server:visible').count()) === 2,
		'The server cut is drawn on both links')
	const markerPosition = name => clientRoute.locator(name).evaluate(mark => mark.transform.baseVal.getItem(0).matrix.e)
	assert.ok((await markerPosition('.traffic-cut-server')) < (await markerPosition('.traffic-cut-client')))
	await server.getByText('No connected client', { exact: true }).waitFor()
	assert.equal(await outside.locator('#connection[data-status=connected]').count(), 1)
	await orderTitle(second).fill('Updated during the server outage')
	assert.notEqual(await orderTitle(first).inputValue(), 'Updated during the server outage')
	await serverNetwork.click()
	await eventually(async () => (await orderTitle(first).inputValue()) === 'Updated during the server outage',
		'The clients reconnect and share offline changes when the server network is restored')
	await eventually(async () => (await chart.locator('.traffic-cut-server:visible').count()) === 0,
		'The restored links no longer show an outage')
	assert.equal(await serverNetwork.getAttribute('aria-pressed'), 'true')

	await serverNetwork.click()
	await eventually(async () => (await chart.locator('.traffic-cut-server:visible').count()) === 2,
		'The server network can be cut again')
	await page.getByRole('button', { name: 'Close Client 1' }).dblclick()
	await page.getByRole('dialog', { name: 'Close all clients?' }).getByRole('button', { name: 'Close all' }).click()
	await eventually(async () => (await chart.locator('.traffic-client').count()) === 0,
		'Closing the client panels also removes their simulated offline links')
	assert.equal(await server.locator('#transmissions-total').textContent(), '0')
	assert.equal(await serverNetwork.getAttribute('aria-pressed'), 'false')
	await serverNetwork.click()

	await page.setViewportSize({ width: 390, height: 800 })
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
})

test('detached panels can disconnect and restore their network from the first panel', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	await page.goto(base + '/?c1=1&c2=2&s=4')

	const dashboardClientNetwork = page.getByRole('button', { name: 'Client 1 network' })
	const dashboardServerNetwork = page.getByRole('button', { name: 'Server network' })
	const serverFrame = page.frameLocator('iframe[title="Server"]')
	const layout = page.locator('#panel-layout input:checked + span')
	const colour = element => element.evaluate(node => getComputedStyle(node).backgroundColor)
	const accent = await colour(layout)
	assert.equal(await colour(dashboardClientNetwork), accent)

	await serverFrame.getByText('2 connected clients', { exact: true }).waitFor()
	await dashboardClientNetwork.click()
	await serverFrame.getByText('1 connected client', { exact: true }).waitFor()
	const openingClient = page.waitForEvent('popup')
	await page.getByRole('button', { name: 'Open Client 1 in new window' }).click()
	const client = await openingClient
	errorsIn(t, client)
	await client.setViewportSize({ width: 390, height: 800 })

	const clientPanel = client.locator('main > .panel').first()
	const clientNetwork = clientPanel.getByRole('button', { name: 'Client 1 network', pressed: false })
	await clientNetwork.locator('.network-cross').waitFor()
	const field = await orderTitle(client).boundingBox()
	const formPanelBox = await clientPanel.boundingBox()
	const clientButtonBox = await clientNetwork.boundingBox()
	assert.ok(clientButtonBox.y + clientButtonBox.height < field.y)
	assert.ok(formPanelBox.x + formPanelBox.width - clientButtonBox.x - clientButtonBox.width < 16)
	await clientNetwork.click()
	await serverFrame.getByText('2 connected clients', { exact: true }).waitFor()

	const clientOnline = clientPanel.getByRole('button', { name: 'Client 1 network', pressed: true })
	await clientOnline.waitFor()
	assert.equal(await colour(clientOnline), accent)
	await clientOnline.click()
	await serverFrame.getByText('1 connected client', { exact: true }).waitFor()
	assert.equal(await dashboardClientNetwork.getAttribute('aria-pressed'), 'false')
	await dashboardClientNetwork.click()
	await clientOnline.waitFor()
	await serverFrame.getByText('2 connected clients', { exact: true }).waitFor()
	await page.locator('#client-1').getByRole('button', { name: 'Bring back here' }).click()
	await page.getByRole('button', { name: 'Open Client 1 in new window' }).waitFor()

	const openingServer = page.waitForEvent('popup')
	await page.getByRole('button', { name: 'Open Server in new window' }).click()
	const server = await openingServer
	errorsIn(t, server)
	const serverPanel = server.locator('main > .panel').first()
	const serverNetwork = serverPanel.getByRole('button', { name: 'Server network' })
	await serverNetwork.waitFor()
	const serverPanelBox = await serverPanel.boundingBox()
	const serverButtonBox = await serverNetwork.boundingBox()
	const heading = await serverPanel.getByRole('heading', { name: 'WebSocket server' }).boundingBox()
	assert.ok(Math.abs(serverButtonBox.y - heading.y) < serverButtonBox.height)
	assert.ok(serverPanelBox.x + serverPanelBox.width - serverButtonBox.x - serverButtonBox.width < 16)
	assert.equal(await colour(serverNetwork), accent)

	await serverNetwork.click()
	await serverPanel.getByText('No connected client', { exact: true }).waitFor()
	assert.equal(await dashboardServerNetwork.getAttribute('aria-pressed'), 'false')
	await serverNetwork.click()
	await serverPanel.getByText('2 connected clients', { exact: true }).waitFor()
	assert.equal(await dashboardServerNetwork.getAttribute('aria-pressed'), 'true')
})

test('the server panel can be moved to a window, returned, closed and reopened', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	await page.goto(base + '/?s=2&c1=1&c2=3')
	const position = key => new URL(page.url()).searchParams.get(key)
	const panel = page.locator('#server')
	const server = page.frameLocator('iframe[title="Server"]')
	await server.getByRole('heading', { name: 'WebSocket server' }).waitFor()
	assert.equal(position('s'), '2')
	assert.equal(await page.getByRole('tab').count(), 3)
	const pop = page.waitForEvent('popup')
	await panel.getByRole('button', { name: 'Open Server in new window' }).click()
	const popup = await pop
	errorsIn(t, popup)
	await popup.getByRole('heading', { name: 'WebSocket server' }).waitFor()
	await panel.getByRole('button', { name: 'Bring back here' }).waitFor()
	assert.equal(position('s'), null)
	assert.match(new URL(page.url()).search, /&ws(?:&|$)/)
	await panel.getByRole('button', { name: 'Bring back here' }).click()
	await panel.getByRole('button', { name: 'Close Server' }).waitFor()
	assert.equal(popup.isClosed(), true)
	assert.equal(position('s'), '2')
	assert.equal(position('ws'), null)
	await panel.getByRole('button', { name: 'Close Server' }).click()
	await panel.locator('iframe').waitFor({ state: 'hidden' })
	assert.equal(await panel.locator('iframe').getAttribute('src'), null)
	assert.equal(position('s'), '')
	await page.getByRole('tab', { name: 'Server', exact: true }).click()
	await server.getByRole('heading', { name: 'WebSocket server' }).waitFor()
	assert.equal(position('s'), '2')
})

test('the code headers wrap at narrow widths and share the server and language preferences', async t => {
	const browser = await openBrowser(t)
	const base = await serveDemo(t)
	const context = await browser.newContext({ viewport: { width: 900, height: 800 } })
	const client = await context.newPage()
	const server = await context.newPage()
	errorsIn(t, client, server)
	await Promise.all([client.goto(base + '/client.html'), server.goto(base + '/server-view.html')])
	await client.locator('summary').click()
	await server.locator('.code-example > summary').click()
	await server.getByText('Express', { exact: true }).click()
	assert.equal(await server.evaluate(() => localStorage.getItem('webServer')), 'express')
	await languageChoice(client, 'HTML').click()
	assert.equal(await client.locator('#source-file').innerText(), 'index.html')
	assert.equal(await server.evaluate(() => localStorage.getItem('programmingLanguage')), 'html')
	await server.reload()
	await server.locator('.code-example[open]').waitFor()
	assert.equal(await server.getByRole('radio', { name: 'Express' }).isChecked(), true)
	await server.getByRole('switch', { name: 'Show TypeScript' }).click()
	await eventually(async () => (await client.locator('#source-file').innerText()) === 'client.ts',
		'TypeScript is restored through the same-origin preference')
	for (const page of [client, server]) {
		const wide = await page.locator('.code-example[open]').evaluate(details => {
			const box = selector => details.querySelector(selector).getBoundingClientRect().toJSON()
			return [box('summary'), box('.source-file'), box('.source-actions'), box('#copy')]
		})
		assert.ok(wide[0].right < wide[1].left && wide[1].right < wide[2].left)
		assert.ok(Math.abs(wide[2].right - wide[3].right) < 1)
		await page.setViewportSize({ width: 390, height: 800 })
		const narrow = await page.locator('.code-example[open]').evaluate(details => {
			const box = selector => details.querySelector(selector).getBoundingClientRect().toJSON()
			return [box('summary'), box('.source-file'), box('.source-actions'), box('#copy')]
		})
		assert.ok(narrow[0].bottom <= narrow[1].top && narrow[1].right < narrow[2].left)
		assert.ok(Math.abs(narrow[2].right - narrow[3].right) < 1)
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
	}
})

test('the dashboard assigns a unique name to each of its 100 scrollable client tabs', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 390, height: 844 } })
	errorsIn(t, page)
	await page.route('**/client.html?*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
	await page.goto(url)
	await page.locator('#add-client').evaluate(button => {
		for (let index = 0; index < 101; index ++) {
			button.click()
		}
	})
	const tabs = page.getByRole('tablist')
	assert.equal(await tabs.getByRole('tab').count(), 101)
	assert.equal(await tabs.getByRole('tab', { name: 'Client 100', exact: true }).count(), 1)
	assert.equal(await page.getByRole('button', { name: 'Add client' }).isDisabled(), true)
	assert.equal(await page.locator('#add-client-action').getAttribute('title'), 'The demo supports up to 100 clients')
	assert.equal(await tabs.evaluate(element => (element.scrollWidth > element.clientWidth) && (element.scrollLeft > 0)), true)
	const titles = await page.locator('#panels section[id^=client-] h2').allTextContents()
	assert.deepEqual(titles, Object.values(people).map((name, index) => 'Client ' + (index + 1) + ' · ' + name))
	assert.equal(new Set(Object.values(people)).size, 100)
	assert.ok(Object.values(people).every(name => /^\p{L}.* \p{L}/u.test(name) && !/^Guest\b/i.test(name)))
})

test('the server panel reports demo names only for the selected session', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1280, height: 900 } })
	const guest   = await browser.newPage()
	errorsIn(t, page, guest)
	await page.goto(url + '/demo/')
	const room = new URL(page.url()).searchParams.get('room')
	const list = page.frameLocator('iframe[title="Server"]').locator('#server-clients')
	await list.filter({ hasText: 'Sam Rivera' }).waitFor()

	const otherRoom = room.replace(/^./, digit => digit === '0' ? '1' : '0')
	const client    = new URL('/client.html', url)
	client.searchParams.set('person', 'guest-100')
	client.searchParams.set('room', otherRoom)
	await guest.goto(client.href)
	await guest.locator('#connection[data-status=connected]').waitFor({ state: 'attached' })
	await eventually(async () => {
		const status = await page.request.get(url + '/server-status?room=' + otherRoom)
		return (await status.json()).clients.includes(people['guest-100'])
	}, 'The running server resolves the final catalogue name')
	assert.equal(await list.filter({ hasText: people['guest-100'] }).count(), 0)

	client.searchParams.set('room', room)
	await guest.goto(client.href)
	await list.filter({ hasText: people['guest-100'] }).waitFor()
	await guest.close()
	await list.filter({ hasText: people['guest-100'] }).waitFor({ state: 'detached' })
})

test('focus and presence badges use the catalogue name when a running server reports Guest', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const first   = await browser.newPage()
	const second  = await browser.newPage()
	errorsIn(t, first, second)
	await second.routeWebSocket('**/@itrocks/sync?*', client => {
		const server = client.connectToServer()
		server.onMessage(data => {
			const message = JSON.parse(data.toString())
			for (const { user } of message.participants ?? []) {
				if (user.id === 'guest-6') user.name = 'Guest 6'
			}
			client.send(JSON.stringify(message))
		})
	})
	await first.goto(url + '/client.html?person=guest-6&plugins=focus,presence')
	await second.goto(url + '/client.html?person=sam&plugins=focus,presence')
	const rosterBadge = second.locator('#participants [title="Nora Benamar"]')
	await rosterBadge.waitFor()
	await orderTitle(first).focus()
	const badge = second.locator('.itrocks-sync-badge[title="Nora Benamar"]')
	await badge.waitFor()
	assert.equal(await badge.getAttribute('aria-label'), 'Nora Benamar')
	assert.equal(await rosterBadge.textContent(), await badge.textContent())
	const background = element => getComputedStyle(element).backgroundColor
	assert.equal(await rosterBadge.evaluate(background), await badge.evaluate(background))
})

test('the dashboard switches the participant roster independently of focus', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	await page.goto(url)
	const client = page.frameLocator('iframe[title="Client 1"]')
	const badge  = client.locator('#participants [title="Sam Rivera"]')
	const label  = client.locator('label[for=order-title]')
	const option = page.locator('[data-plugin=presence]')
	await badge.waitFor()
	assert.equal(await option.isChecked(), true)
	assert.match(await client.locator('#source-code').textContent(), /presence\(\{ selector: '#participants' \}\)/)
	const labelBox = await label.boundingBox()
	const badgeBox = await badge.boundingBox()
	const inputBox = await orderTitle(client).boundingBox()
	assert.ok(badgeBox.x >= labelBox.x + labelBox.width)
	assert.ok(badgeBox.y >= labelBox.y && badgeBox.y + badgeBox.height <= labelBox.y + labelBox.height)
	assert.ok(Math.abs((badgeBox.x + badgeBox.width) - (inputBox.x + inputBox.width)) < 1)
	await option.uncheck()
	await badge.waitFor({ state: 'detached' })
	assert.equal((await label.boundingBox()).y, labelBox.y)
	assert.equal((await orderTitle(client).boundingBox()).y, inputBox.y)
	assert.equal(await page.locator('[data-plugin=focus]').isChecked(), true)
	await option.check()
	await badge.waitFor()

	await page.setViewportSize({ width: 390, height: 900 })
	assert.ok(await badge.evaluate(element => {
		const roster = element.parentElement
		const label  = roster.previousElementSibling
		const input  = label.control
		roster.append(...Array.from({ length: 20 }, () => element.cloneNode(true)))
		const badgeBounds = roster.getBoundingClientRect()
		const inputBounds = input.getBoundingClientRect()
		return (label.getBoundingClientRect().bottom <= badgeBounds.top)
			&& (badgeBounds.bottom <= inputBounds.top)
			&& (badgeBounds.right <= inputBounds.right)
	}), 'The roster wraps between the title label and the field when the badges need more space')
})

test('enabling only the focus plugin shares field focus without synchronising data', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t)
	const page    = await browser.newPage({ viewport: { width: 1200, height: 900 } })
	errorsIn(t, page)
	const wire = observeWire(page)
	await page.goto(url)
	const first  = page.frameLocator('iframe[title="Client 1"]')
	const second = page.frameLocator('iframe[title="Client 2"]')

	await page.locator('#toggle-plugins').uncheck()
	await page.locator('[data-plugin=focus]').check()
	assert.deepEqual(await page.locator('[data-plugin]:checked').evaluateAll(
		inputs => inputs.map(input => input.dataset.plugin)
	), ['focus'])
	assert.equal(await page.locator('#toggle-plugins').evaluate(input => input.indeterminate), true)
	for (const client of [first, second]) {
		await eventually(
			async () => (await currentPlugins(client))?.join() === 'focus',
			'The client applies the global focus-only configuration'
		)
		await client.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' })
		assert.equal(await client.locator('#order-collections').isVisible(), false)
	}

	const previous = await orderTitle(second).inputValue()
	await orderTitle(first).focus()
	const badge = second.locator('.itrocks-sync-badge[title="Alex Morgan"]')
	await eventually(async () => (await badge.isVisible())
		&& (JSON.stringify(await second.locator('.itrocks-sync-focus').boundingBox())
			=== JSON.stringify(await orderTitle(second).boundingBox())), 'Sam sees the focus outline on the order title')

	await orderTitle(first).fill('Private draft')
	await orderTitle(first).evaluate(control => control.setSelectionRange(5, 5))
	assert.equal(await first.locator('.demo-text-selection').isVisible(), false)
	const afterFocus = wire.length
	await second.locator('#order-notes').click()
	assert.equal(await orderTitle(first).evaluate(control => control.ownerDocument.hasFocus()), false)
	assert.equal(await orderTitle(first).getAttribute('data-demo-focus'), '')
	await first.locator('.demo-text-selection .caret').waitFor()
	const caret = await first.locator('.demo-text-selection .caret').boundingBox()
	const input = await orderTitle(first).boundingBox()
	assert.ok(caret.height > 0 && (caret.x > input.x) && (caret.x < input.x + input.width))
	assert.deepEqual(await second.locator('.itrocks-sync-focus').boundingBox(), await orderTitle(second).boundingBox())
	await first.locator('#order-title').evaluate(control => {
		control.ownerDocument.defaultView.dispatchEvent(new Event('blur'))
	})
	await eventually(async () => await first.locator('.itrocks-sync-badge[title="Sam Rivera"]').isVisible(),
		'Switching clients shares both remembered fields')
	assert.equal(wire.slice(afterFocus).some(message =>
		(message.direction === 'out') && (message.type === 'focus') && (message.field === null)), false)
	assert.doesNotMatch(await first.locator('#source-code').textContent(), /rememberFocus|rememberTextSelection|data-demo-focus/)

	const notes = first.locator('#order-notes')
	await notes.fill('First line\nSecond line')
	await notes.evaluate(control => control.setSelectionRange(2, 15))
	await second.locator('#order-notes').click()
	await first.locator('.demo-text-selection .range').first().waitFor()
	assert.ok(await first.locator('.demo-text-selection .range').count() > 1)
	await eventually(async () =>
		JSON.stringify(await second.locator('.itrocks-sync-focus').boundingBox())
		=== JSON.stringify(await second.locator('#order-notes').boundingBox()), 'The peer indicator follows the last field')
	assert.equal(await orderTitle(first).getAttribute('data-demo-focus'), null)
	assert.equal(await orderTitle(second).inputValue(), previous)
	assert.equal(wire.some(message => (message.direction === 'out') && (message.type === 'push')), false)
	assert.equal(wire.slice(afterFocus).some(message =>
		(message.direction === 'out') && ['cursor', 'range'].includes(message.type)), false)

	await layoutChoice(page, 1).click()
	await page.getByRole('tab', { name: 'Client 1' }).click()
	assert.equal(await orderTitle(second).isVisible(), false)
	await orderTitle(first).focus()
	assert.equal(await orderTitle(first).getAttribute('data-demo-focus'), '')
	await page.getByRole('tab', { name: 'Client 2' }).click()
	let geometry
	await eventually(async () => {
		geometry = {
			badge: await badge.isVisible(),
			field: await orderTitle(second).boundingBox(),
			outline: await second.locator('.itrocks-sync-focus').boundingBox()
		}
		return geometry.badge && (JSON.stringify(geometry.outline) === JSON.stringify(geometry.field))
	}, 'The peer shows the focus heard while hidden', () => ({
		geometry,
		focusFrames: wire.filter(message => (message.direction === 'out') && (message.type === 'focus')).slice(-6)
	}))
	await layoutChoice(page, 4).click()

	await page.locator('[data-plugin=rows]').check()
	for (const client of [first, second]) {
		await client.locator('#order-collections').waitFor()
		await client.getByRole('table').waitFor()
		await client.locator('#delivery-notes').waitFor()
		await client.locator('#connection[data-status="connected"]').waitFor({ state: 'attached' })
	}
	const peerNotes = second.locator('#delivery-notes [data-field=instruction]')
	const count     = await peerNotes.count()
	await first.locator('#add-delivery-note').click()
	await eventually(async () => (await peerNotes.count()) === count + 1, 'A list insertion syncs with field values disabled')
	assert.equal(await orderTitle(second).inputValue(), previous)
})
