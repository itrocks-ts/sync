import assert from 'node:assert/strict'
import test from 'node:test'
import { errorsIn, eventually, observeWire, openBrowser, serveDemo } from './browser-helpers.js'

const deploymentPath = '/demo/client.html'
const item = (page, index = 0) => page.locator('#inventory-rows [data-field=item]').nth(index)

async function inventory(page)
{
	return page.locator('.inventory').evaluate(table => ({
		headers: Array.from(table.tHead.rows[0].cells, cell => cell.dataset.syncColumn),
		rows: Array.from(table.tBodies[0].rows, row => Array.from(row.cells, cell => {
			const control = cell.querySelector('[data-field]')
			return {
				column: cell.dataset.syncColumn,
				key: cell.querySelector('[type=hidden]')?.value,
				label: cell.querySelector('label')?.htmlFor,
				name: control?.name,
				value: (control?.type === 'checkbox') ? control.checked : control?.value
			}
		}))
	}))
}

test('Chromium and Firefox edit the same deployment and end with equivalent form DOM', async t => {
	const chromium = await openBrowser(t, 'chromium')
	const firefox = await openBrowser(t, 'firefox')
	const url = await serveDemo(t)
	const first = await chromium.newPage()
	const second = await firefox.newPage()
	errorsIn(t, first, second)
	const wires = [first, second].map(observeWire)
	await Promise.all([first.goto(url + deploymentPath + '?person=alex'), second.goto(url + deploymentPath + '?person=sam')])
	await eventually(() => wires.every(wire => wire.some(message => message.type === 'history')), 'Both engines join')

	await item(first).fill('Padded envelopes')
	await eventually(async () => await item(second).inputValue() === 'Padded envelopes', 'Chromium sends value to Firefox')
	await second.locator('[data-field=ready]').first().uncheck()
	await first.getByRole('button', { name: 'Move Item right' }).click()
	await second.getByRole('button', { name: 'Add item' }).click()
	await item(second, 3).fill('Desk calendar')

	await eventually(async () => (await item(first, 3).inputValue()) === 'Desk calendar', 'Firefox adds and edits a row')
	await first.locator('#inventory-rows tr').last().getByRole('button', { name: 'Move row up' }).click()
	await second.locator('#inventory-rows tr').first().getByRole('button', { name: 'Remove row' }).click()
	await eventually(async () => {
		const a = await inventory(first)
		const b = await inventory(second)
		return (a.rows.length === 3) && (JSON.stringify(a) === JSON.stringify(b))
	}, 'The two browser engines agree on the resulting form')
	assert.deepEqual(await inventory(first), await inventory(second))
})
