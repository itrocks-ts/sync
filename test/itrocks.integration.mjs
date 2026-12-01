import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { dragText, errorsIn, eventually, observeWire, openBrowser } from './browser-helpers.js'

const participants = page => page.locator('form[data-action=edit] > header > ul.general.actions + div.sync-participants')
const roster = page => participants(page).locator('.itrocks-sync-presence-badge')

async function launch(t, options = {})
{
	const child = fork(fileURLToPath(new URL('./fixtures/itrocks.cjs', import.meta.url)), {
		env: { ...process.env, ...options }, execArgv: [], silent: true
	})
	let output = ''
	child.stdout.on('data', text => { output += text })
	child.stderr.on('data', text => { output += text })
	t.after(async () => {
		if (child.exitCode !== null || child.signalCode) return
		if (child.connected) child.send('close')
		const timeout = setTimeout(() => child.kill(), 2000)
		await once(child, 'exit')
		clearTimeout(timeout)
	})

	const { port, directory, prefix, keepsPrefix } = await Promise.race([
		once(child, 'message').then(([message]) => message),
		once(child, 'exit').then(([code]) => { throw new Error('Framework exited ' + code + '\n' + output) })
	])
	t.after(() => rm(directory, { recursive: true, force: true }))

	const origin = 'http://127.0.0.1:' + port
	return { prefix, base: origin + (keepsPrefix ? prefix : ''), origin, output: () => output }
}

test('installation activates authorised collaboration in standard it.rocks edit forms', { timeout: 45_000 }, async t => {
	const { base, output } = await launch(t)
	const browser = await openBrowser(t)
	const first = await browser.newPage()
	const second = await browser.newPage()
	const third = await browser.newPage()
	errorsIn(t, first, second, third)
	const wires = [first, second, third].map(observeWire)
	for (const page of [first, second, third]) {
		page.setDefaultTimeout(8000)
		page.setDefaultNavigationTimeout(12000)
	}

	for (const [index, page] of [first, second, third].entries()) {
		const name = ['Alex', 'Sam', 'Jo'][index]
		const login = await page.request.get(base + '/sync-fixture/login?user=' + name)
		assert.equal(login.status(), 200, output() + '\n' + await login.text())
	}
	const home = await first.goto(base + '/sync-fixture/home')
	assert.equal(home.status(), 200, output())
	assert.equal(await first.locator('form[data-action=edit]').count(), 0)
	assert.equal(wires[0].length, 0)

	const navigation = first.waitForResponse(response => response.url().endsWith('/sync-fixture-record/1/edit'))
	await first.locator('main a[href$="/sync-fixture-record/1/edit"]').click({ timeout: 5000 })
	assert.equal((await navigation).status(), 200, output())
	await second.goto(base + '/sync-fixture-record/1/edit')
	await third.goto(base + '/sync-fixture-record/2/edit')
	await eventually(() => wires.every(wire => wire.some(message => message.type === 'history')), 'all edits join',
		() => ({output: output(), wires}))
	const rooms = wires.map(wire => wire.find(message => message.type === 'history').session)
	assert.equal(rooms[0], rooms[1])
	assert.equal(await first.locator('form[data-action=edit]').getAttribute('data-sync-session'), null)
	assert.notEqual(rooms[0], rooms[2])
	assert.ok(wires[0].some(message => message.type === 'hello' && message.user.name === 'Alex'))

	await eventually(async () => (await roster(first).allTextContents()).join() === 'S'
		&& (await roster(second).allTextContents()).join() === 'A', 'Each standard editor shows the other participant')
	assert.equal(await participants(third).count(), 1)
	assert.equal(await roster(third).count(), 0)
	const viewport = second.viewportSize()
	for (const width of [viewport.width, 390]) {
		await second.setViewportSize({ width, height: viewport.height })
		assert.ok(await participants(second).evaluate(element => {
			const actions = element.previousElementSibling.getBoundingClientRect()
			const roster  = element.getBoundingClientRect()
			return (actions.top === roster.top) && (actions.right <= roster.left) && (roster.width > 0)
		}), `Participants are to the right of the actions at ${width}px`)
	}
	await second.setViewportSize(viewport)

	await first.locator('form[data-action=edit] input[name=title]').fill('Shared in it.rocks')
	await eventually(async () => await second.locator('form[data-action=edit] input[name=title]').inputValue()
		=== 'Shared in it.rocks', 'standard edit synchronises')
	const focusBadge = second.locator('.itrocks-sync-focus .itrocks-sync-badge').filter({ hasText: 'A' })
	await focusBadge.waitFor()
	const badgeDetails = badge => badge.evaluate(element => ({
		colour: getComputedStyle(element).backgroundColor,
		initials: element.textContent,
		name: element.title
	}))
	assert.deepEqual(await badgeDetails(roster(second)), await badgeDetails(focusBadge))
	await first.locator('form[data-action=edit] input[name=title]').blur()
	await focusBadge.waitFor({ state: 'detached' })
	assert.deepEqual(await roster(second).allTextContents(), ['A'])
	await first.locator('form[data-action=edit] input[name=title]').focus()
	await first.locator('form[data-action=edit] input[name=title]').evaluate(input => input.setSelectionRange(1, 6))
	await eventually(async () => await second.locator('.itrocks-sync-cursor-selection').count() === 1,
		'The standard editor shares the selection by default')
	assert.equal(await third.locator('.itrocks-sync-cursor').count(), 0)
	for (const page of [first, second]) {
		await page.locator('form[data-action=edit] .object.properties').evaluate(properties => {
			properties.insertAdjacentHTML('beforeend',
				'<li><textarea id="sync-notes" cols="45">First line with plenty of space\nSecond line</textarea></li>'
				+ '<li><div id="sync-details" contenteditable="plaintext-only">alpha bravo charlie delta</div></li>')
		})
	}
	const highlight = second.locator('.itrocks-sync-cursor-selection')
	const caret = second.locator('.itrocks-sync-cursor-caret')
	const notes = first.locator('#sync-notes')
	await notes.focus()
	await notes.evaluate(control => control.setSelectionRange(2, 35))
	await eventually(async () => await highlight.count() === 2, 'A textarea selection spans both lines in the peer')
	const details = first.locator('#sync-details')
	await details.focus()
	const selectNativeRanges = field => field.evaluate(control => {
		const selection = document.getSelection()
		selection.removeAllRanges()
		for (const [start, end] of [[1, 5], [12, 17]]) {
			const range = document.createRange()
			range.setStart(control.firstChild, start)
			range.setEnd(control.firstChild, end)
			selection.addRange(range)
		}
		return selection.rangeCount
	})
	const firefox = browser.browserType().name() === 'firefox'
	const ranges = await selectNativeRanges(details)
	assert.equal(ranges, firefox ? 2 : 1)
	await eventually(async () => {
		if ((await highlight.count()) !== ranges) return false
		const bounds = await second.locator('#sync-details').boundingBox()
		const first  = await highlight.first().boundingBox()
		if (!first || !bounds || (first.y < bounds.y) || (first.y >= bounds.y + bounds.height)) return false
		if (ranges === 1) return true
		const last = await highlight.last().boundingBox()
		return last && (last.x > first.x + first.width)
	}, 'The standard editor shares every native contenteditable range and keeps the gap')
	for (const selector of ['input[name=title]', '#sync-notes', '#sync-details']) {
		const field = first.locator('form[data-action=edit] ' + selector)
		const peer  = second.locator('form[data-action=edit] ' + selector)
		const nativeRanges = (selector === '#sync-details') && firefox
		if (nativeRanges) {
			await field.focus()
			assert.equal(await selectNativeRanges(field), 2)
		}
		else {
			await field.click()
			await dragText(first, field, 1, 5)
			await eventually(async () => (await highlight.count()) === 1, selector + ' shares the initial range')
			await dragText(first, field, 12, 17, true)
		}
		await eventually(async () => {
			if ((await highlight.count()) !== 2) return false
			const [left, right, bounds] = await Promise.all([
				highlight.first().boundingBox(), highlight.last().boundingBox(), peer.boundingBox()
			])
			return left && right && bounds && (left.y >= bounds.y) && (left.y < bounds.y + bounds.height)
				&& (right.x > left.x + left.width)
		}, selector + ' shares both disjoint ranges through the standard editor',
		() => wires[1].filter(message => message.type === 'range').slice(-5))
		await caret.waitFor()
		if (!nativeRanges) {
			await first.locator('.itrocks-sync-local-selection .range').waitFor()
		}
		const beforeBlur = wires[1].length
		await first.evaluate(() => window.dispatchEvent(new Event('blur')))
		await caret.waitFor({ state: 'detached' })
		await eventually(async () => (await first.locator('.itrocks-sync-local-selection .range').count()) === 2,
			'Both local ranges are retained while inactive')
		assert.equal(await highlight.count(), 2, 'The peer still displays both ranges')

		// Native selection can expose only the most recent range when the tab becomes active again.
		await field.evaluate(control => {
			if (control.isContentEditable) {
				const selection = document.getSelection()
				selection.setBaseAndExtent(control.firstChild, 12, control.firstChild, 17)
			}
		})
		await first.evaluate(() => window.dispatchEvent(new Event('focus')))
		await caret.waitFor()
		await first.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
		assert.equal(await highlight.count(), 2, 'The peer keeps both ranges on reactivation')
		assert.ok(wires[1].slice(beforeBlur).filter(message => message.type === 'range')
			.every(message => message.selection?.ranges.length === 2))
		await field.press('End')
		await eventually(async () => (await highlight.count()) === 0, selector + ' clears the ranges after navigation')
	}
	assert.equal(await third.locator('form[data-action=edit] input[name=title]').inputValue(), 'Original record')
	const background = await second.locator('form[data-action=edit] input[name=title]').evaluate(field =>
		field.style.backgroundColor)
	assert.ok(background)
	const firstTitle  = first.locator('form[data-action=edit] input[name=title]')
	const secondTitle = second.locator('form[data-action=edit] input[name=title]')
	await firstTitle.fill('Original record')
	await eventually(async () => await secondTitle.evaluate(field =>
		(field.value === 'Original record') && !field.style.backgroundColor), 'Restoring the stored value clears the tint')
	await firstTitle.fill('Shared in it.rocks')
	await eventually(async () => await secondTitle.evaluate(field =>
		(field.value === 'Shared in it.rocks') && Boolean(field.style.backgroundColor)), 'A subsequent remote edit is tinted')
	const table = first.locator('table.component-table')
	await eventually(async () => Boolean(await table.getAttribute('data-table-id')), 'The component editor is attached')
	await table.locator('thead button[data-insert-row=last]').click()
	const label = table.locator('tbody input[name$=".label"]').first()
	await eventually(async () => await label.evaluate(input => document.activeElement === input),
		'The native component editor focuses the newly inserted row')
	await label.fill('Shared component')
	const remote = second.locator('table.component-table tbody input[name$=".label"]')
	await eventually(async () => (await remote.first().inputValue()) === 'Shared component', 'Component reaches peer')
	assert.match(await remote.first().getAttribute('name'), /^lines\.\d+\.label$/)
	const screenshots = process.env.SYNC_SCREENSHOTS
	if (screenshots) {
		await mkdir(screenshots, { recursive: true })
		await second.locator('form[data-action=edit]').screenshot({
			path: join(screenshots, 'standard-editor.png'), animations: 'disabled', caret: 'hide'
		})
	}

	const cookies = await third.context().cookies()
	const socket = new (await import('ws')).default(base.replace(/^http/, 'ws') + '/@itrocks/sync', {
		headers: { origin: base, cookie: cookies.map(({ name, value }) => name + '=' + value).join('; ') }
	})
	t.after(() => socket.terminate())
	const [hello] = await once(socket, 'message')
	assert.equal(JSON.parse(hello).user.name, 'Jo')
	socket.send(JSON.stringify({ type: 'join', session: rooms[0], known: [] }))
	const [denied] = await once(socket, 'message')
	assert.equal(JSON.parse(denied).type, 'denied')

	const saved = first.waitForResponse(response => response.request().method() === 'POST')
	await first.locator('form[data-action=edit] input[type=submit]').click()
	assert.equal((await saved).status(), 200)
	await third.goto(base + '/sync-fixture-record/1/edit')
	assert.equal(await third.locator('form[data-action=edit] input[name=title]').inputValue(), 'Shared in it.rocks')
	await eventually(() => wires[2].some(message => message.type === 'history' && message.session === rooms[0]),
		'Reopening the saved record reuses its room')
	assert.equal(await third.locator('form[data-action=edit] input[name=title]').evaluate(field =>
		field.style.backgroundColor), '')
	await eventually(async () => (await roster(second).allTextContents()).includes('J'),
		'Participants see the other user when they open this record')
	await third.close()
	await eventually(async () => !(await roster(second).allTextContents()).includes('J'),
		'Closing the editor removes that participant')
	await browser.close()
})


test('the standard bootstrap can be disabled in application configuration', { timeout: 45_000 }, async t => {
	const { base } = await launch(t, { SYNC_FIXTURE_DISABLED: '1' })
	const login = await fetch(base + '/sync-fixture/login?user=Alex')
	const cookie = login.headers.get('set-cookie').split(';')[0]
	const edit = await fetch(base + '/sync-fixture-record/1/edit', { headers: { cookie } })
	assert.equal(edit.status, 200)
	const html = await edit.text()
	assert.match(html, /data-action="edit"/)
	assert.doesNotMatch(html, /form-sync[.]js/)
})

test('standard editing uses the same record and WebSocket URLs under a retained proxy prefix',
	{ timeout: 45_000 }, async t => {
		const { base, origin, prefix, output } = await launch(t, {
			SYNC_FIXTURE_PREFIX: '/mount/app',
			SYNC_FIXTURE_PREFIX_KEPT: '1'
		})
		const browser = await openBrowser(t)
		const page = await browser.newPage({ extraHTTPHeaders: { 'x-forwarded-prefix': prefix } })
		errorsIn(t, page)
		const wire = observeWire(page)
		const login = await page.request.get(base + '/sync-fixture/login?user=Alex')
		assert.equal(login.status(), 200, output())
		await page.goto(base + '/sync-fixture-record/1/edit')
		await eventually(() => wire.some(message => message.type === 'history'), 'prefixed editor joins',
			() => ({ output: output(), wire }))
		assert.equal(wire.find(message => message.type === 'history').session, origin + prefix + '/sync-fixture-record/1')
		await browser.close()
	})
