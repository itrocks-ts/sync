import assert from 'node:assert/strict'
import test from 'node:test'
import { errorsIn, eventually, observeWire, openBrowser, serveDemo } from './browser-helpers.js'

const plugins = ['fields', 'focus', 'rows', 'rowOrder', 'columnOrder', 'naming', 'reconciliation', 'range', 'cursor', 'hilight']
const fixture = `
	<input id="title" value="Original">
	<table>
		<thead><tr><th data-sync-column="item">Item</th><th data-sync-column="amount">Amount</th></tr></thead>
		<tbody id="entries">
			<tr data-id="a">
				<td data-sync-column="item"><input id="item-0" name="item[0][label]" value="A"></td>
				<td data-sync-column="amount"><input name="item[0][amount]" value="1"></td>
			</tr>
			<tr data-id="b">
				<td data-sync-column="item"><input id="item-1" name="item[1][label]" value="B"></td>
				<td data-sync-column="amount"><input name="item[1][amount]" value="2"></td>
			</tr>
		</tbody>
	</table>
	<template id="row"><tr>
		<td data-sync-column="item"><input id="item-0" name="item[0][label]"></td>
		<td data-sync-column="amount"><input name="item[0][amount]"></td>
	</tr></template>
`

test('all 1024 combinations of ten plugins work through the public browser API', { timeout: 480_000 }, async t => {
	const browser = await openBrowser(t)
	const url = await serveDemo(t, { '/matrix': '<body></body>' })
	const [first, second] = await Promise.all([browser.newPage(), browser.newPage()])
	errorsIn(t, first, second)
	const wires = [first, second].map(observeWire)
	for (const page of [first, second]) {
		await page.goto(url + '/matrix')
	}

	async function mount(page, mask, selected, person, persisted = false)
	{
		await page.evaluate(async ({ mask, selected, person, persisted, fixture }) => {
			window.matrix?.destroy()
			const api = await import('/dist/client/index.js')
			const form = document.createElement('form')
			form.name = 'matrix-' + mask
			form.innerHTML = fixture
			if (persisted) {
				const row = form.querySelector('#row').content.firstElementChild.cloneNode(true)
				row.dataset.id = 'saved'
				row.querySelector('[name$="[label]"]').value = 'New'
				row.querySelector('[name$="[amount]"]').value = '3'
				form.querySelector('#entries').append(row)
			}
			document.body.replaceChildren(form)
			window.matrix = api.sync({
				debounce: 0,
				server: '/@itrocks/sync?person=' + person,
				collections: [{ selector: '#entries', key: '[data-id]', create: '#row' }],
				plugins: selected.map(name => api[name]())
			})
		}, { mask, selected, person, persisted, fixture })
	}

	for (let mask = 0; mask < (2 ** plugins.length); mask ++) {
		const selected = plugins.filter((_plugin, index) => Boolean(mask & (2 ** index)))
		const context = selected.join(', ') || 'no plugins'
		await t.test(context, async () => {
			const belongs = message => message.session?.includes('matrix-' + mask + '"')
			const history = wire => wire.filter(message =>
				(message.direction === 'in') && (message.type === 'history') && belongs(message))
			const writes = (type, wire = wires[0]) => wire.some(message =>
				(message.direction === 'out') && belongs(message) && message.transactions?.some(tx => tx.type === type))
			await Promise.all([mount(first, mask, selected, 'alex'), mount(second, mask, selected, 'sam')])
			await eventually(() => wires.every(wire => history(wire).length), 'Both peers joined ' + context,
				() => wires.map(wire => wire.slice(-8)))
			await first.evaluate(() => {
				const title = document.querySelector('#title')
				title.focus()
				title.value = 'Changed'
				title.dispatchEvent(new Event('input', { bubbles: true }))
				title.setSelectionRange(1, 3)

				const entries = document.querySelector('#entries')
				const added = document.querySelector('#row').content.firstElementChild.cloneNode(true)
				added.querySelector('[name$="[label]"]').value = 'New'
				added.querySelector('[name$="[amount]"]').value = '3'
				entries.prepend(entries.children[1])
				entries.append(added)
				for (const row of entries.closest('table').rows) {
					row.prepend(row.cells[1])
				}
			})

			const expected = {
				title: selected.includes('fields') ? 'Changed' : 'Original',
				tinted: selected.includes('fields') && selected.includes('hilight'),
				rowOrder: selected.includes('rowOrder') ? 'b,a' : 'a,b',
				columnOrder: selected.includes('columnOrder') ? 'amount' : 'item',
				rowCount: selected.includes('rows') ? 3 : 2,
				label: (selected.includes('rows') && selected.includes('fields')) ? 'New' : '',
				focus: selected.includes('focus') ? 1 : 0,
				cursor: selected.includes('cursor') ? 1 : 0,
				range: selected.includes('range') ? 1 : 0
			}
			async function state()
			{
				return second.evaluate(() => {
					const entries = document.querySelector('#entries')
					return {
						title: document.querySelector('#title').value,
						tinted: Boolean(document.querySelector('#title').style.backgroundColor),
						rowOrder: [...entries.querySelectorAll('[data-id]')].map(row => row.dataset.id).join(','),
						columnOrder: document.querySelector('thead th').dataset.syncColumn,
						rowCount: entries.rows.length,
						label: entries.querySelector('tr:not([data-id]) [name$="[label]"]')?.value ?? '',
						focus: document.querySelectorAll('.itrocks-sync-badge').length,
						cursor: document.querySelectorAll('.itrocks-sync-cursor-caret').length,
						range: document.querySelectorAll('.itrocks-sync-cursor-selection').length
					}
				})
			}
			await eventually(async () => JSON.stringify(await state()) === JSON.stringify(expected), 'DOM agrees for ' + context,
				() => ({ expected, traffic: wires[1].slice(-10) }))
			const locallyNamed = await first.locator('#entries tr:not([data-id]) input').first().getAttribute('name')
			assert.equal(locallyNamed.includes('[2]'), selected.includes('naming'), context)

			const transactionTypes = {
				columnOrder: 'order-columns',
				fields: 'field',
				naming: 'name-row',
				rowOrder: 'order-rows',
				rows: 'add-row'
			}
			for (const [plugin, type] of Object.entries(transactionTypes)) {
				assert.equal(writes(type), selected.includes(plugin), type)
			}

			await first.locator('#title').blur()
			await eventually(async () => {
				const { cursor, focus, range } = await state()
				return (cursor === 0) && (focus === 0) && (range === 0)
			}, 'Focus, cursor and range indicators clear')

			if (selected.includes('rows')) {
				const reconciles = selected.includes('reconciliation')
				await mount(second, mask, selected, 'sam', true)
				await eventually(async () =>
					(history(wires[1]).length >= 2)
					&& (await second.locator('#entries tr').count() === (reconciles ? 3 : 4))
					&& (writes('associate-rows', wires[1]) === reconciles),
				'Saved copy handles row identity according to the reconciliation setting')
				assert.equal(await second.locator('#entries [data-id=saved]').count(), 1)
			}

			await first.locator('#entries [data-id=a]').evaluate(row => row.remove())
			if (selected.includes('rows')) {
				await eventually(async () => await second.locator('#entries [data-id=a]').count() === 0,
					'Removing an item reaches the peer')
			}
			else {
				assert.equal(await second.locator('#entries [data-id=a]').count(), 1)
			}
		})
	}
})
