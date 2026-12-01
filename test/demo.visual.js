import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { eventually, openPair } from './browser-helpers.js'

async function view(page)
{
	return page.locator('.inventory').evaluate(table => ({
		headers: Array.from(table.tHead.rows[0].cells, head => [head.dataset.syncColumn, head.innerText]),
		rows: Array.from(table.tBodies[0].rows, row => Array.from(row.cells, cell => ({
			column: cell.dataset.syncColumn,
			fields: Array.from(cell.querySelectorAll('input:not([type=hidden]), select'), field => ({
				name: field.name,
				value: field.value,
				checked: field.checked,
				id: field.id,
				label: cell.querySelector('label')?.htmlFor
			}))
		})))
	}))
}

for (const width of [1120, 390]) {
	test('demo DOM and rendered table converge after remote edits at ' + width + ' px', async t => {
		const plugins = 'fields,hilight,rows,row-order,column-order,naming,reconciliation'
		const { first, second } = await openPair(t, ['alex', 'sam'].map(person =>
			'/client.html?person=' + person + '&plugins=' + plugins))
		for (const page of [first, second]) {
			await page.setViewportSize({ width, height: 860 })
		}

		await first.locator('[data-field=item]').first().fill('Recycled paper')
		await second.locator('[data-field=location]').nth(1).selectOption('Administration')
		await first.getByRole('button', { name: 'Move Item right' }).click()
		await second.getByRole('button', { name: 'Add item' }).click()
		await first.locator('#inventory-rows [data-field=item]').last().fill('Staples')
		await first.locator('#inventory-rows tr').last().getByRole('button', { name: 'Move row up' }).click()
		await second.locator('#inventory-rows tr').first().getByRole('button', { name: 'Remove row' }).click()
		await second.locator('[data-field=quantity]').nth(1).fill('17')

		await eventually(async () => {
			const one = await view(first)
			const two = await view(second)
			return (JSON.stringify(one) === JSON.stringify(two))
				&& one.rows.some(row => row.some(cell => cell.fields.some(field => field.value === '17')))
		}, 'The rendered controls, order and labels agree at ' + width)

		const quantity = first.locator('[data-field=quantity]').nth(1)
		assert.ok(await quantity.evaluate(field => field.closest('td').style.backgroundColor.startsWith('color-mix(')))
		assert.equal(await quantity.evaluate(field => field.style.backgroundColor), '')

		for (const page of [first, second]) {
			await page.mouse.move(1, 1)
			await page.evaluate(() => {
				document.activeElement.blur()
				document.querySelector('.table-frame').scrollLeft = 0
				window.scrollTo(0, 0)
			})
		}
		const options = {
			animations: 'disabled', caret: 'hide', scale: 'css',
			style: '.inventory :is(td, [data-field]) { background-color: revert !important; }'
		}
		const [left, right] = await Promise.all([first, second].map(page => page.locator('.table-frame').screenshot(options)))
		const directory = process.env.SYNC_SCREENSHOTS
		if (directory) {
			await mkdir(directory, { recursive: true })
			await Promise.all([
				writeFile(join(directory, width + '-alex.png'), left),
				writeFile(join(directory, width + '-sam.png'), right),
				first.screenshot({ fullPage: true, path: join(directory, width + '-demo.png') })
			])
		}
		if (!left.equals(right)) {
			const diff = await pixelDifference(first, left, right)
			assert.ok(diff && (diff.maximum <= 8) && (diff.fraction <= 0.005),
				'Unexpected visual difference at ' + width + ': ' + JSON.stringify(diff))
		}
	})
}

async function pixelDifference(page, left, right)
{
	return page.evaluate(async ([first, second]) => {
		async function pixels(base64)
		{
			const png = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
			const image = await createImageBitmap(new Blob([png], { type: 'image/png' }))
			const canvas = new OffscreenCanvas(image.width, image.height)
			const context = canvas.getContext('2d')
			context.drawImage(image, 0, 0)
			return context.getImageData(0, 0, image.width, image.height)
		}
		const a = await pixels(first)
		const b = await pixels(second)
		if ((a.width !== b.width) || (a.height !== b.height)) return null
		let maximum = 0
		let changed = 0
		for (let index = 0; index < a.data.length; index += 4) {
			const delta = Math.max(
				Math.abs(a.data[index] - b.data[index]),
				Math.abs(a.data[index + 1] - b.data[index + 1]),
				Math.abs(a.data[index + 2] - b.data[index + 2]),
				Math.abs(a.data[index + 3] - b.data[index + 3])
			)
			if (delta) changed ++
			maximum = Math.max(maximum, delta)
		}
		return { maximum, fraction: changed / (a.width * a.height) }
	}, [left.toString('base64'), right.toString('base64')])
}

test('remembered focus keeps its local outline and the peer badge after window blur', async t => {
	const { first, second } = await openPair(t)
	const field = second.locator('[data-field=item]').first()
	await field.focus()
	const outline = first.locator('.itrocks-sync-focus')
	const badge = outline.locator('.itrocks-sync-badge')
	await eventually(async () => await badge.isVisible(), 'The remote badge is visible')
	assert.equal(await badge.getAttribute('title'), 'Sam Rivera')
	assert.equal(await badge.textContent(), 'SR')
	assert.equal(await second.locator('.itrocks-sync-badge').count(), 0)
	const opening = (await first.locator('td[data-sync-column=item]').first().boundingBox())
	const border = await outline.boundingBox()
	assert.deepEqual(border, opening)
	assert.notEqual(await outline.evaluate(frame => getComputedStyle(frame).borderTopColor), 'transparent')

	const directory = process.env.SYNC_SCREENSHOTS
	if (directory) {
		await mkdir(directory, { recursive: true })
		await first.screenshot({ fullPage: true, path: join(directory, 'remote-focus.png') })
	}
	await field.blur()
	await second.evaluate(() => window.dispatchEvent(new Event('blur')))
	assert.equal(await field.getAttribute('data-demo-focus'), '')
	assert.equal(await field.evaluate(node => getComputedStyle(node.closest('td')).outlineStyle), 'solid')
	assert.equal(await badge.isVisible(), true)
	await second.close()
	await eventually(async () => await outline.count() === 0, 'Closing the client removes its indicator')
})
