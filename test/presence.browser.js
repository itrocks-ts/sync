import assert from 'node:assert/strict'
import test   from 'node:test'
import { errorsIn, eventually, observeWire, openBrowser, serveDemo } from './browser-helpers.js'

const fixture = `
	<form id="shared">
		<div class="participants"><strong>Participants</strong></div>
		<label>Title <input name="title"></label>
	</form>
	<form id="separate">
		<div class="participants"></div>
	</form>
`

test('presence follows other people in the same form independently of focus', async t => {
	const browser = await openBrowser(t)
	const url     = await serveDemo(t, { '/presence-fixture': fixture })

	async function mount(person, roster = false)
	{
		const page = await browser.newPage()
		const wire = observeWire(page)
		errorsIn(t, page)
		await page.goto(url + '/presence-fixture')
		await page.evaluate(async ({ person, roster }) => {
			const { focus, presence, sync } = await import('/dist/client/index.js')
			const plugins = [focus()]
			if (roster) {
				plugins.push(presence({ selector: '.participants:not(:has(> span))' }))
			}
			window.collaboration = sync({
				plugins,
				selector : roster ? 'form' : '#shared',
				server   : '/@itrocks/sync?person=' + person
			})
		}, { person, roster })
		await eventually(() => wire.some(message => message.type === 'history'), person + ' joins')
		return { page, wire }
	}

	const { page, wire } = await mount('alex', true)
	const otherTab       = await mount('alex')
	const target         = page.locator('#shared .participants')
	const badges         = target.locator('.itrocks-sync-presence-badge')
	const focusBadge     = page.locator('.itrocks-sync-badge')
	const names          = () => badges.evaluateAll(nodes => nodes.map(node => node.title))
	const sawMembership  = (count, after = 0) => wire.slice(after).some(message => (message.type === 'presence')
		&& (message.participants.length === count))

	await eventually(() => sawMembership(2), 'Both tabs of the local identity join')
	assert.deepEqual(await names(), [])

	const peer      = await mount('sam')
	const duplicate = await mount('sam')
	await eventually(() => sawMembership(4), 'Both connections of the remote identity join')
	assert.deepEqual(await names(), ['Sam Rivera'])
	assert.equal(await page.locator('#separate .itrocks-sync-presence-badge').count(), 0)
	assert.equal(await focusBadge.count(), 0)

	await peer.page.bringToFront()
	await peer.page.getByRole('textbox', { name: 'Title' }).click()
	await focusBadge.waitFor()
	const appearance = element => [element.textContent, getComputedStyle(element).backgroundColor]
	assert.deepEqual(await badges.evaluate(appearance), await focusBadge.evaluate(appearance))
	await peer.page.getByRole('textbox', { name: 'Title' }).blur()
	await focusBadge.waitFor({ state: 'detached' })
	assert.deepEqual(await names(), ['Sam Rivera'])

	await target.evaluate(container => {
		const replacement = container.cloneNode(false)
		replacement.append(container.querySelector('strong'))
		container.replaceWith(replacement)
	})
	await eventually(async () => (await names()).length === 1, 'Presence follows a replaced container')
	assert.equal(await target.locator('strong').textContent(), 'Participants')

	const beforeClose = wire.length
	await duplicate.page.close()
	await eventually(() => sawMembership(3, beforeClose), 'One remote connection leaves')
	assert.deepEqual(await names(), ['Sam Rivera'])
	await peer.page.close()
	await badges.waitFor({ state: 'detached' })
	await otherTab.page.close()

	await mount('camille')
	await badges.waitFor()
	await page.evaluate(() => window.collaboration.destroy())
	assert.deepEqual(await names(), [])
	assert.equal(await target.locator('strong').textContent(), 'Participants')
})
