import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { openBrowser as launchBrowser } from './browser-helpers.js'

async function openBrowser(t)
{
	const browser = await launchBrowser(t)

	const page = await browser.newPage()
	await page.route('https://sync.test/**', async route => {
		const { pathname } = new URL(route.request().url())
		if (pathname === '/') {
			await route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' })
		}
		else if (pathname.startsWith('/dist/client/') || pathname.startsWith('/dist/shared/')) {
			const body = await readFile(new URL('..' + pathname, import.meta.url), 'utf8')
			await route.fulfill({ contentType: 'text/javascript', body })
		}
		else {
			await route.abort()
		}
	})
	await page.goto('https://sync.test/')
	await page.evaluate(async () => {
		const { paintAuthorBackground } = await import('/dist/client/author-background.js')
		const { Collections }    = await import('/dist/client/collections.js')
		const { columnIdentity } = await import('/dist/client/collections/table-columns.js')
		const { columnOrder }    = await import('/dist/client/plugins/column-order/index.js')
		const { rowOrder }       = await import('/dist/client/plugins/row-order/index.js')
		const { rows }           = await import('/dist/client/plugins/rows/index.js')

		window.columnIdentity = columnIdentity
		window.paintAuthorBackground = paintAuthorBackground
		window.client = (id, markup, options, plugins = [rows(), rowOrder(), columnOrder()]) => {
			const form = document.createElement('form')
			form.innerHTML = markup
			document.body.append(form)

			const collections  = new Collections(form, options, id)
			const transactions = new Map()
			const published    = []
			const observer     = new MutationObserver(() => {})
			let   historyReads = 0
			let   timestamp    = 0

			observer.observe(form, { attributes: true, childList: true, subtree: true })
			const context = {
				client: id, collections, form,
				history: () => {
					historyReads ++
					return [...transactions.values()]
				},
				mute: change => {
					change()
					observer.takeRecords()
				},
				publish: (type, data) => {
					timestamp ++
					const transaction = { id: id + timestamp, client: id, timestamp, type, data }
					transactions.set(transaction.id, transaction)
					published.push(transaction)
					return transaction
				},
				snapshot: row => ({ value: row.querySelector('input')?.value ?? '' })
			}

			const lifecycle = plugins.map(plugin => plugin.init(context))
			return {
				collections, form, published,
				historyReads: () => historyReads,
				mutate(change) {
					change()
					collections.refresh()
					const records = observer.takeRecords()
					for (const plugin of lifecycle) plugin.observe?.(records)
					for (const plugin of lifecycle) plugin.flush?.('local')
				},
				receive(...incoming) {
					for (const transaction of incoming) {
						transactions.set(transaction.id, transaction)
						for (const plugin of lifecycle) plugin.receive?.(transaction)
					}
					for (const plugin of lifecycle) plugin.flush?.('remote')
				},
				rows() {
					const [collection] = collections.states()
					return collection?.items().map(row => collections.identify(collection, row))
				}
			}
		}
		window.rows = rows
		window.rowOrder = rowOrder
	})
	return page
}

test('Automatic collections share keyed rows in tables and lists through adjacent templates', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(async () => {
		const { sync } = await import('/dist/client/index.js')
		const markup = `
			<table>
				<thead><tr><th><input value="Heading"></th></tr></thead>
				<tbody></tbody>
				<tfoot><tr><td><input value="Total"></td></tr></tfoot>
			</table>
			<template><tr><td><input name="items.0.id"></td></tr></template>
			<ul></ul>
			<template><li><input type="hidden" name="notes[0][id]"></li></template>
			<ol><li data-id="saved"><textarea></textarea></li></ol>`
		const source = window.client('source', markup, [])
		const target = window.client('target', markup, sync.autoCollections)
		const state  = client => client.collections.states().map(collection => [
			collection.element.localName,
			collection.items().map(row => [client.collections.identify(collection, row), row.querySelector('input')?.value])
		])

		const empty = state(target)
		source.mutate(() => {
			const table = source.form.querySelector('table')
			const list  = source.form.querySelector('ul')
			const row   = table.nextElementSibling.content.firstElementChild.cloneNode(true)
			const item  = list.nextElementSibling.content.firstElementChild.cloneNode(true)
			row.querySelector('input').value = 'item-1'
			item.querySelector('input').value = 'note-1'
			table.tBodies[0].append(row)
			list.append(item)
		})
		target.receive(...source.published)

		return {
			empty,
			entries: sync.autoCollections.length,
			published: source.published.map(({ data, type }) => [type, data.row]),
			source: state(source),
			target: state(target)
		}
	})

	assert.equal(result.entries, 1)
	assert.deepEqual(result.empty, [['tbody', []], ['ul', []], ['ol', [['key:saved', undefined]]]])
	assert.deepEqual(result.published, [['add-row', 'key:item-1'], ['add-row', 'key:note-1']])
	assert.deepEqual(result.target, [
		['tbody', [['key:item-1', 'item-1']]],
		['ul', [['key:note-1', 'note-1']]],
		['ol', [['key:saved', undefined]]]
	])
	assert.deepEqual(result.target, result.source)
})

test('Explicit collections infer direct row and list item tags when items is omitted', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = `
			<table>
				<thead><tr></tr><template></template></thead>
				<tbody><tr></tr><template></template></tbody>
				<tfoot><tr></tr><template></template></tfoot>
			</table>
			<ol><li></li><template></template></ol>
			<ul><li></li><template></template></ul>
			<div class="custom"><section></section><aside></aside></div>`
		const client = window.client('custom', markup, [{ selector: 'thead, tbody, tfoot, ol, ul, .custom' }])
		return client.collections.states().map(collection => [
			collection.element.localName,
			collection.items().map(item => item.localName)
		])
	})

	assert.deepEqual(result, [
		['thead', ['tr']], ['tbody', ['tr']], ['tfoot', ['tr']],
		['ol', ['li']], ['ul', ['li']], ['div', ['section', 'aside']]
	])
})

test('Concurrent row operations converge, preserve nodes, and produce no echoes', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<ol><li data-id="a"><input value="a"></li><li data-id="b"><input value="b"></li>'
			+ '<li data-id="c"><input value="c"></li></ol>'
		const first  = window.client('first', markup, [])
		const second = window.client('second', markup, [])
		const third  = window.client('third', markup, [])
		const old    = first.form.querySelector('[data-id=c]')

		first.mutate(() => {
			const row = document.createElement('li')
			row.innerHTML = '<input value="new value">'
			first.form.querySelector('[data-id=a]').after(row)
		})
		second.mutate(() => {
			const list = second.form.querySelector('ol')
			list.prepend(list.lastElementChild)
		})

		const [add]   = first.published
		const [order] = second.published
		first.receive(order)
		second.receive(add)
		third.receive(order, add)

		const deleted = { ...add, id: 'delete', timestamp: 3, type: 'remove-row',
			data: { collection: add.data.collection, row: add.data.row } }
		const fourth = window.client('fourth', markup, [])
		fourth.receive(deleted)
		fourth.receive(add, order)

		return {
			first: first.rows(),
			second: second.rows(),
			third: third.rows(),
			fourth: fourth.rows(),
			newId: add.data.row,
			newValue: add.data.values.value,
			preserved: first.form.querySelector('[data-id=c]') === old,
			published: [first, second, third, fourth].map(client => client.published.map(tx => tx.type))
		}
	})

	assert.deepEqual(result.first, ['key:c', 'key:a', result.newId, 'key:b'])
	assert.deepEqual(result.second, result.first)
	assert.deepEqual(result.third, result.first)
	assert.deepEqual(result.fourth, ['key:c', 'key:a', 'key:b'])
	assert.equal(result.newValue, 'new value')
	assert.equal(result.preserved, true)
	assert.deepEqual(result.published, [['add-row'], ['order-rows'], [], []])
})

test('Rows materialize through an adjacent template or a callback and start from a blank clone', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const client = window.client('template', '<ol></ol><template><li data-id="template">'
			+ '<label for="input">Value</label><input id="input" value="model">'
			+ '<select><option value="first">First</option><option value="second" selected>Second</option></select>'
			+ '</li></template>', [])
		const [list] = client.collections.states()
		const data   = { after: null, collection: list.id, row: 'created', values: {} }
		const create = { id: 'create', client: 'remote', timestamp: 1, type: 'add-row', data }

		client.receive(create)
		const row = list.items()[0]
		const input = row.querySelector('input')
		const select = row.querySelector('select')
		const checking = {
			blankSelection: select.selectedIndex,
			hasSelectedDefault: [...select.options].some(option => option.defaultSelected)
		}
		client.mutate(() => {
			input.value = 'Changed'
			select.value = 'second'
			client.form.reset()
		})

		const callback = window.client('callback', '<table><tbody></tbody></table>', [{
			selector: 'tbody',
			items: ':scope > tr',
			create(collection, row) {
				if (row.row === 'html') return '<tr><td>from HTML</td></tr>'
				collection.insertRow().insertCell().textContent = 'from host function'
			}
		}])
		const [body] = callback.collections.states()
		const change = (row, after) => ({
			...create, id: row,
			data: { ...data, after, collection: body.id, row }
		})
		callback.receive(change('html', null), change('inserted', 'html'))

		return {
			value: input.value,
			label: row.querySelector('label').htmlFor,
			input: input.id,
			oldId: row.getAttribute('data-id'),
			creator: client.collections.creator(list.id, 'created'),
			cleanReset: (select.value === 'first') && (client.rows()[0] === 'created') && !client.published.length,
			...checking,
			callback: body.items().map(row => row.textContent)
		}
	})

	assert.deepEqual(result, {
		value: '', label: 'input-sync-created', input: 'input-sync-created', oldId: null,
		creator: 'remote', blankSelection: -1, hasSelectedDefault: false, cleanReset: true,
		callback: ['from HTML', 'from host function']
	})
})

test('Column replay retains header, cell and colgroup relationships and stable duplicate labels', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<table><colgroup><col data-column="a"><col data-column="b"><col data-column="c"></colgroup>'
			+ '<thead><tr><th id="a">Repeat</th><th id="b">Repeat</th><th id="c">Other</th></tr></thead>'
			+ '<tbody><tr><td><input value="a"></td><td><input value="b"></td><td><input value="c"></td></tr>'
			+ '<tr><td colspan="3"><input value="span"></td></tr></tbody></table>'
		const source = window.client('source', markup, [])
		const target = window.client('target', markup, [])
		const first  = target.form.querySelector('input')
		const field  = window.columnIdentity(first)
		const span   = window.columnIdentity(target.form.querySelector('td[colspan] input'))
		const moves  = new MutationObserver(() => {})
		const row    = target.form.querySelector('tbody tr')
		moves.observe(row, { childList: true })

		source.mutate(() => {
			for (const selector of ['colgroup', 'thead tr', 'tbody tr']) {
				const parent = source.form.querySelector(selector)
				parent.append(parent.firstElementChild)
			}
		})
		target.receive(...source.published)

		return {
			cells: [...row.querySelectorAll('input')].map(input => input.value),
			cols: [...target.form.querySelectorAll('col')].map(col => col.dataset.column),
			headers: [...target.form.querySelectorAll('th')].map(th => th.id),
			moves: moves.takeRecords().reduce((total, record) => total + record.addedNodes.length, 0),
			published: [source, target].map(client => client.published.map(tx => tx.type)),
			stable: (row.lastElementChild.firstElementChild === first) && (window.columnIdentity(first) === field)
				&& (window.columnIdentity(target.form.querySelector('td[colspan] input')) === span)
		}
	})

	assert.deepEqual(result, {
		cells: ['b', 'c', 'a'], cols: ['b', 'c', 'a'], headers: ['b', 'c', 'a'],
		moves: 1, published: [['order-columns'], []], stable: true
	})
})

test('Rows cloned from templates bind to columns in their original layout after a reorder', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<table><thead><tr><th data-sync-column="a">A</th><th data-sync-column="b">B</th></tr></thead>'
			+ '<tbody></tbody></table><template><tr><td><input placeholder="a"></td>'
			+ '<td data-column-id="b"><input placeholder="b"></td></tr></template>'
		const source = window.client('source', markup, [])
		const target = window.client('target', markup, [])
		const [body] = target.collections.states()

		source.mutate(() => {
			const header = source.form.querySelector('thead tr')
			header.prepend(header.lastElementChild)
		})
		target.receive(...source.published)
		target.receive({
			client: 'remote', id: 'created', timestamp: 2, type: 'add-row',
			data: { after: null, collection: body.id, row: 'created', values: {} }
		})

		return [...body.items()[0].querySelectorAll('input')].map(input => [
			input.placeholder, JSON.parse(window.columnIdentity(input))[1]
		])
	})

	assert.deepEqual(result, [['b', 'b'], ['a', 'a']])
})

test('The rows-only plugin heals late anchors and remembers deleted baseline placements', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const live = '<ul><li data-id="a"><input></li><li data-id="b"><input></li><li data-id="c"><input></li></ul>'
		const saved = '<ul><li data-id="a"><input></li><li data-id="c"><input></li></ul>'
		const first = window.client('first', live, [], [window.rows()])
		const second = window.client('second', saved, [], [window.rows()])
		const [collection] = first.collections.states()

		const add = (row, after, timestamp) => ({
			client: 'remote', id: row, timestamp, type: 'add-row',
			data: { after, collection: collection.id, row, values: {} }
		})
		const child = add('child', 'parent', 2)
		const parent = add('parent', 'key:b', 1)
		first.receive(child)
		const before = first.rows()
		first.receive(parent)
		const after = first.rows()

		first.mutate(() => first.form.querySelector('[data-id=b]').remove())
		const [remove] = first.published
		second.receive(remove)
		second.receive(child, parent)
		return { before, after, first: first.rows(), second: second.rows() }
	})

	assert.deepEqual(result, {
		before: ['key:a', 'key:b', 'key:c', 'child'],
		after: ['key:a', 'key:b', 'parent', 'child', 'key:c'],
		first: ['key:a', 'parent', 'child', 'key:c'],
		second: ['key:a', 'parent', 'child', 'key:c']
	})
})

test('A keyed remote row keeps its own business key and clears inherited collaboration styling', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<ul><li data-record="old"><input value="old" style="background-color: mintcream"></li></ul>'
		const client = window.client('client', markup, [{ selector: 'ul', items: ':scope > li', key: '[data-record]' }])
		const [list] = client.collections.states()
		const model  = list.items()[0]
		const field  = model.querySelector('input')
		window.paintAuthorBackground(field, 'red')

		client.receive({
			client: 'remote', id: 'created', timestamp: 1, type: 'add-row',
			data: { after: 'key:old', collection: list.id, row: 'key:new', values: {} }
		})

		const copy = list.items()[1]
		const input = copy.querySelector('input')
		return {
			key: client.collections.businessKey(list, copy), original: model.getAttribute('data-record'),
			background: input.style.backgroundColor, sourceBackground: field.style.backgroundColor, value: input.value
		}
	})

	assert.equal(result.key, 'new')
	assert.equal(result.original, 'old')
	assert.equal(result.background, 'mintcream')
	assert.match(result.sourceBackground, /color-mix/)
	assert.equal(result.value, '')
})

test('Unrelated field traffic does not revisit structural history, row lists, or table grids', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<table><thead><tr><th>Value</th></tr></thead><tbody>'
			+ '<tr data-id="original"><td><div contenteditable="true">Original</div></td></tr></tbody></table>'
		const client = window.client('client', markup, [])
		const [collection] = client.collections.states()
		const control = collection.items()[0].querySelector('[contenteditable]')
		const table   = client.form.querySelector('table')

		client.receive({
			client: 'remote', id: 'row-1', timestamp: 1, type: 'add-row',
			data: { after: 'key:original', collection: collection.id, row: 'created', values: {} }
		})
		const originalItems = collection.items
		const tableRows     = Object.getOwnPropertyDescriptor(HTMLTableElement.prototype, 'rows').get
		let itemReads       = 0
		let gridReads       = 0

		Object.defineProperty(table, 'rows', {
			get() {
				gridReads ++
				return tableRows.call(table)
			}
		})
		collection.items = () => {
			itemReads ++
			return originalItems()
		}

		const afterInsertion = client.historyReads()
		for (let index = 0; index < 250; index ++) {
			client.mutate(() => control.textContent = 'Value ' + index)
			client.receive({
				client: 'remote', id: 'field-' + index, timestamp: index + 10, type: 'field',
				data: { address: { collection: collection.id, row: 'key:original', field: 'editable' }, value: String(index) }
			})
			if (!client.collections.locate(control) || !window.columnIdentity(control)) {
				throw new Error('The field lost its row or column identity')
			}
			if (!client.collections.findRow(collection.id, 'key:original')) {
				throw new Error('The current row could not be located')
			}
		}

		return { afterInsertion, historyReads: client.historyReads(), itemReads, gridReads }
	})

	assert.deepEqual(result, { afterInsertion: 2, historyReads: 2, itemReads: 0, gridReads: 0 })
})

test('Interleaved columns preserve their colgroup styling and original column nodes', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<table><colgroup id="warm" class="warm"><col data-name="a"><col data-name="b"></colgroup>'
			+ '<colgroup id="cool" class="cool"><col data-name="c"><col data-name="d"></colgroup>'
			+ '<thead><tr><th>A</th><th>B</th><th>C</th><th>D</th></tr></thead>'
			+ '<tbody><tr><td>a</td><td>b</td><td>c</td><td>d</td></tr></tbody></table>'
		const source = window.client('source', markup, [])
		const target = window.client('target', markup, [])
		const saved  = [...target.form.querySelectorAll('col')]

		source.mutate(() => {
			const header = source.form.querySelector('thead tr')
			header.cells[1].before(header.cells[2])
		})
		target.receive(...source.published)

		return {
			styles: [...target.form.querySelectorAll('col')].map(col => [col.dataset.name, col.parentElement.className]),
			cells: [...target.form.querySelectorAll('td')].map(cell => cell.textContent),
			groups: [...target.form.querySelectorAll('colgroup')].map(group => group.id),
			preserved: saved.every(col => target.form.contains(col))
		}
	})

	assert.deepEqual(result, {
		styles: [['a', 'warm'], ['c', 'cool'], ['b', 'warm'], ['d', 'cool']],
		cells: ['a', 'c', 'b', 'd'], groups: ['warm', 'cool', '', ''], preserved: true
	})
})

test('Rebinding preserves mounted originals and restores a displaced historical projection', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<ol><li data-id="a"><input value="a"></li><li data-id="b"><input value="b"></li></ol>'
		const client = window.client('client', markup, [])
		const { collections } = client
		const [list] = collections.states()
		const [a, b] = list.items()
		const add = (row, after, timestamp) => ({
			client: 'remote', id: row, timestamp, type: 'add-row',
			data: { after, collection: list.id, row, values: {} }
		})

		client.receive(add('x', 'key:a', 1), add('y', 'key:b', 2))
		const projectedX = collections.findRow(list.id, 'x')
		const projectedY = collections.findRow(list.id, 'y')
		const historic   = new Set(['x', 'y'])
		const bind = entries => {
			const accepted = collections.rebind(list.id, new Map(entries), historic)
			client.receive()
			return accepted
		}

		const first    = bind([['x', 'key:a']])
		const revised  = bind([['x', 'key:b'], ['y', 'key:a']])
		const rejected = !bind([['key:a', 'key:b'], ['x', 'key:b']])
		const undone   = bind([['x', 'key:b']])
		const restored = collections.findRow(list.id, 'y')
		const located  = collections.locate(restored.querySelector('input'))

		return {
			first, revised, rejected, undone,
			aPreserved: collections.findRow(list.id, 'key:a') === a,
			bPreserved: collections.findRow(list.id, 'x') === b,
			oldXRemoved: !projectedX.isConnected,
			oldYRemoved: !projectedY.isConnected,
			restored: located.raw,
			owner: collections.creator(list.id, 'y'),
			published: client.published.length
		}
	})

	assert.deepEqual(result, {
		first: true, revised: true, rejected: true, undone: true, aPreserved: true, bPreserved: true,
		oldXRemoved: true, oldYRemoved: true, restored: 'y', owner: 'remote', published: 0
	})
})

test('An aliased creation retains raw identity when it materializes before the persisted row', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const client = window.client('client', '<ol><li data-id="a"><input></li></ol>', [])
		const { collections } = client
		const [list] = collections.states()

		collections.rebind(list.id, new Map([['temporary', 'key:future']]), new Set(['temporary']))
		client.receive({
			client: 'remote', id: 'add', timestamp: 1, type: 'add-row',
			data: { after: 'key:a', collection: list.id, row: 'temporary', values: {} }
		})
		const row      = collections.findRow(list.id, 'key:future')
		const location = collections.locate(row.querySelector('input'))
		client.mutate(() => list.element.prepend(row))
		const [order] = client.published

		collections.rebind(list.id, new Map(), new Set(['temporary']))
		client.receive()

		return {
			canonical: location.row, raw: location.raw, [order.type]: order.data.rows,
			sameElement: collections.findRow(list.id, 'temporary') === row,
			noStaleCache: collections.findRow(list.id, 'key:future') === undefined,
			creator: collections.creator(list.id, 'temporary')
		}
	})

	assert.deepEqual(result, {
		canonical: 'key:future', raw: 'temporary', 'order-rows': ['temporary', 'key:a'],
		sameElement: true, noStaleCache: true, creator: 'remote'
	})
})

test('A late alias rebind moves its tombstone and restores the original node', async t => {
	const page = await openBrowser(t)
	const result = await page.evaluate(() => {
		const markup = '<ol><li data-id="a"><input value="a"></li><li data-id="b"><input value="b"></li></ol>'
		const client = window.client('client', markup, [])
		const { collections } = client
		const [list] = collections.states()
		const [a, b] = list.items()
		a.querySelector('input').value = 'kept when restored'

		const remove = (id, row) => ({
			client: 'remote', id, timestamp: 1, type: 'remove-row',
			data: { collection: list.id, row }
		})
		const bind = entries => {
			collections.rebind(list.id, new Map(entries), new Set(['temporary']))
			client.receive()
		}

		bind([['temporary', 'key:a']])
		client.receive(remove('temporary-tombstone', 'temporary'))
		const temporarilyRemoved = !a.isConnected && b.isConnected

		bind([['temporary', 'key:b']])
		const afterConflict = collections.findRow(list.id, 'key:a') === a && !b.isConnected

		client.receive(remove('real-tombstone', 'key:a'))
		collections.refresh()
		const trackedWhenEmpty = collections.get(list.id) === list

		bind([])
		return {
			temporarilyRemoved, afterConflict, trackedWhenEmpty,
			preservedValue: a.querySelector('input').value,
			final: client.rows(), bRestored: collections.findRow(list.id, 'key:b') === b
		}
	})

	assert.deepEqual(result, {
		temporarilyRemoved: true, afterConflict: true, trackedWhenEmpty: true,
		preservedValue: 'kept when restored', final: ['key:b'], bRestored: true
	})
})
