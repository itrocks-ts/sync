import assert                    from 'node:assert/strict'
import { once }                  from 'node:events'
import { readFile }              from 'node:fs/promises'
import { createServer }          from 'node:http'
import { test }                  from 'node:test'

import { sync as syncWebsocket } from '../dist/server/websocket.js'
import { eventually }            from './browser-helpers.js'
import { observeWire }           from './browser-helpers.js'
import { openBrowser }           from './browser-helpers.js'

const markup = `<form><ul id="actors"><li id="actors_42_0">
	<label for="actors_42_0_name">Actor</label>
	<input id="actors_42_0_name" name="actors[42][0][name]" aria-describedby="actors_42_0_help">
	<span id="actors_42_0_help">Full name</span>
	<input name="form[]">
</li></ul></form>`

async function openClient(browser, client)
{
	const page = await browser.newPage()
	await page.route('https://sync.test/**', async route => {
		const { pathname } = new URL(route.request().url())
		if (pathname === '/') {
			await route.fulfill({ contentType: 'text/html', body: markup })
			return
		}
		if (!pathname.startsWith('/dist/')) {
			await route.abort()
			return
		}
		const body = await readFile(new URL('..' + pathname, import.meta.url), 'utf8')
		await route.fulfill({ contentType: 'text/javascript', body })
	})
	await page.goto('https://sync.test/')
	await page.evaluate(async client => {
		const { Collections } = await import('/dist/client/collections.js')
		const { naming }       = await import('/dist/client/plugins/naming/index.js')
		const form             = document.querySelector('form')
		const collections      = new Collections(form, [{ selector: '#actors' }], client)
		const [collection]    = collections.states()
		const published        = []
		let   timestamp        = 0
		const lifecycle        = naming().init({
			client,
			collections,
			form,
			mute: change => change(),
			publish(type, data) {
				timestamp ++
				const transaction = { client, data, id: client + timestamp, timestamp, type }
				published.push(transaction)
				return transaction
			}
		})
		const initial = collection.items()[0]

		globalThis.namingTest = {
			append(row, creator, index) {
				const element = initial.cloneNode(true)
				for (const node of [element, ...element.querySelectorAll('*')]) {
					for (const attribute of node.attributes) {
						attribute.value = attribute.value.replace('[0]', '[' + index + ']').replace('_0', '_' + index)
					}
				}
				collections.adopt(collection, element, row, creator)
				collection.element.append(element)
			},
			flush(transactions = []) {
				for (const transaction of transactions) {
					lifecycle.receive(transaction)
				}
				lifecycle.flush(transactions.length ? 'remote' : 'local')
				return published.splice(0)
			},
			observeNamingReads() {
				const row      = collection.items().at(-1)
				const input    = row.querySelector('input')
				const observer = new MutationObserver(() => {})
				const query    = row.querySelectorAll
				let   reads    = 0
				row.querySelectorAll = function (selector) {
					reads ++
					return query.call(this, selector)
				}
				lifecycle.receive({ client: 'remote', id: 'field', timestamp: 2, type: 'field' })
				lifecycle.flush('remote')
				lifecycle.flush('local')
				const fieldReads = reads

				observer.observe(row, { attributes: true, subtree: true })
				input.name = 'actors[42][15][name]'
				lifecycle.observe(observer.takeRecords())
				lifecycle.flush('local')
				observer.disconnect()
				delete row.querySelectorAll
				const renamed = published.at(-1)?.data.attributes.find(entry => entry.tag === 'input')
				return { fieldReads, renamed: renamed?.attributes.name }
			},
			rows() {
				return Object.fromEntries(collection.items().slice(1).map(row => {
					const label = row.querySelector('label')
					const input = row.querySelector('input')
					const help  = document.getElementById(input.getAttribute('aria-describedby'))
					return [collections.identify(collection, row), {
						id: row.id,
						input: input.id,
						label: label.control === input,
						name: input.name,
						notes: row.contains(help),
						sharedName: row.querySelector('input:last-child').name
					}]
				}))
			}
		}
	}, client)
	return page
}

async function startServer(t)
{
	const server = createServer(async (request, response) => {
		const { pathname, searchParams } = new URL(request.url, 'http://localhost')
		if (pathname.startsWith('/dist/client/') || pathname.startsWith('/dist/shared/')) {
			const body = await readFile(new URL('..' + pathname, import.meta.url), 'utf8')
			response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(body)
			return
		}
		const savedRow = searchParams.has('saved')
			? '<li data-id="saved"><input name="actors[1][name]" value="Saved actor"></li>'
			: ''
		response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html>
			<form id="actors-form"><ol id="actors">
				<li data-id="existing"><input name="actors[0][name]" value="Existing actor"></li>${savedRow}
			</ol></form>
			<script type="module">
				import { sync } from '/dist/client/index.js'
				window.persisted = document.querySelector('[data-id=saved]')
				sync({ debounce: 0, onStatus: status => { document.body.dataset.status = status } })
			</script>`)
	})
	const collaboration = syncWebsocket({ server, getUser: () => ({ id: 'actor', name: 'Actor' }) })
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	t.after(() => {
		collaboration.close()
		return new Promise(resolve => server.close(resolve))
	})
	return 'http://127.0.0.1:' + server.address().port
}

async function acknowledgedTransaction(wire, type)
{
	let transaction
	await eventually(() => {
		transaction ??= wire.filter(message => (message.direction === 'out') && (message.type === 'push'))
			.flatMap(message => message.transactions).find(entry => entry.type === type)
		return transaction && wire.some(message => (message.type === 'ack')
			&& (Object.hasOwn(message.receipts, transaction.id)
				|| message.transactions?.some(entry => entry.id === transaction.id)))
	}, 'The server acknowledges ' + type, () => wire)
	return transaction
}

test('creator-ranked naming collisions converge and retain label and ARIA links', async t =>
{
	const browser = await openBrowser(t)

	const [first, second] = await Promise.all([openClient(browser, 'first'), openClient(browser, 'second')])
	const [firstNames, secondNames] = await Promise.all([first, second].map((page, index) => page.evaluate(index => {
		const client = ['first', 'second'][index]
		namingTest.append(client + '-row', client, 1)
		return namingTest.flush()
	}, index)))

	const [firstAgain, secondAgain] = await Promise.all([
		first.evaluate(transactions => {
			namingTest.append('second-row', 'second', 0)
			return namingTest.flush(transactions)
		}, secondNames),
		second.evaluate(transactions => {
			namingTest.append('first-row', 'first', 0)
			return namingTest.flush(transactions)
		}, firstNames)
	])
	assert.equal(firstAgain.length, 0)
	assert.equal(secondAgain.length, 1)

	await first.evaluate(transactions => namingTest.flush(transactions), secondAgain)
	const [left, right] = await Promise.all([first, second].map(page => page.evaluate(() => namingTest.rows())))
	assert.deepEqual(left, right)
	assert.deepEqual(left, {
		'first-row': {
			id: 'actors_42_1',
			input: 'actors_42_1_name',
			label: true,
			name: 'actors[42][1][name]',
			notes: true,
			sharedName: 'form[]'
		},
		'second-row': {
			id: 'actors_42_2',
			input: 'actors_42_2_name',
			label: true,
			name: 'actors[42][2][name]',
			notes: true,
			sharedName: 'form[]'
		}
	})
})

test('field-only flushes avoid naming reads and observed name edits still publish', async t =>
{
	const browser = await openBrowser(t)
	const page = await openClient(browser, 'local')
	const result = await page.evaluate(() => {
		namingTest.append('local-row', 'local', 1)
		namingTest.flush()
		return namingTest.observeNamingReads()
	})
	assert.deepEqual(result, { fieldReads: 0, renamed: 'actors[42][15][name]' })
})

test('joining a live session reconciles the persisted row and propagates its identity to the author', async t =>
{
	const browser = await openBrowser(t)

	const url = await startServer(t)
	const author = await browser.newPage()
	const wire = observeWire(author)
	await author.goto(url)
	await author.waitForFunction(() => document.body.dataset.status === 'connected')

	await author.evaluate(() => document.querySelector('#actors').insertAdjacentHTML('beforeend',
		'<li><input name="actors[1][name]" value="Earlier name"></li>'))
	await author.locator('li:last-child input').fill('Saved actor')
	assert.equal(wire.some(message => message.type === 'push'), false)

	const newcomer = await browser.newPage()
	await newcomer.goto(url + '?saved')
	const original = await acknowledgedTransaction(wire, 'add-row')
	await acknowledgedTransaction(wire, 'field')
	let association
	await eventually(() => {
		association = wire.filter(message => (message.direction === 'in') && (message.type === 'transactions'))
			.flatMap(message => message.transactions).find(entry => entry.type === 'associate-rows')
		return association
	}, 'The author receives the row association', () => wire)
	assert.equal(association.data.first, 'key:saved')
	assert.equal(association.data.second, original.data.row)
	assert.equal(await newcomer.locator('li').count(), 2)
	assert.equal(await newcomer.locator('[data-id=saved]').evaluate(element => element === window.persisted), true)

	await newcomer.locator('[data-id=saved] input').fill('Latest edit')
	await author.waitForFunction(() => document.querySelector('li:last-child input').value === 'Latest edit')
})

test('history associates a saved row before materialization and directs later edits into it', async t =>
{
	const browser = await openBrowser(t)

	const page = await openClient(browser, 'newcomer')
	const result = await page.evaluate(async () => {
		const { Collections }    = await import('/dist/client/collections.js')
		const { FieldAddresses } = await import('/dist/client/field-address.js')
		const { Journal }        = await import('/dist/client/journal.js')
		const { FormLifecycle }  = await import('/dist/client/lifecycle.js')
		const { fields }         = await import('/dist/client/plugins/fields/index.js')
		const { reconciliation } = await import('/dist/client/plugins/reconciliation/index.js')
		const { rows }           = await import('/dist/client/plugins/rows/index.js')
		const form               = document.querySelector('form')
		const original           = form.querySelector('li')
		const input              = original.querySelector('input')
		original.dataset.id      = 'saved-actor'
		input.value              = 'Saved name'

		const options           = [{ selector: '#actors' }]
		const collections       = new Collections(form, options, 'newcomer')
		const addresses         = new FieldAddresses(form, collections)
		const { field, collection } = addresses.address(input)
		const snapshot          = addresses.snapshot(original)
		const journal           = new Journal()
		const received          = []
		const row               = 'temporary-actor'
		const lifecycle         = new FormLifecycle(
			form, 'newcomer', options, [reconciliation(), rows(), fields()], journal,
			(type, data) => {
				const transaction = { id: 'association', client: 'newcomer', timestamp: 3, type, data }
				journal.add(transaction)
				received.push({ type, data })
				return transaction
			}, () => {}, () => {}, () => {}, () => undefined
		)
		const change = (id, timestamp, value) => ({
			client: 'author', id, timestamp, type: 'field',
			data: { address: { collection, field, row }, value }
		})
		const history = [{
			client: 'author', id: 'insert', timestamp: 1, type: 'add-row',
			data: { after: null, collection, row, values: { ...snapshot, [field]: 'Earlier name' } }
		}, change('save', 2, 'Saved name')]
		for (const transaction of history) {
			journal.add(transaction)
		}
		lifecycle.receive(history, true)
		const edit = change('edit', 4, 'Latest name')
		journal.add(edit)
		lifecycle.receive([edit])
		lifecycle.destroy()

		return {
			count: form.querySelectorAll('li').length,
			identity: received[0]?.data.second,
			original: form.querySelector('li') === original,
			types: received.map(({ type }) => type),
			value: input.value
		}
	})
	assert.deepEqual(result, {
		count: 1,
		identity: 'temporary-actor',
		original: true,
		types: ['associate-rows'],
		value: 'Latest name'
	})
})

test('late conflicting aliases consistently move historical field values between the original saved nodes', async t =>
{
	const browser = await openBrowser(t)
	const page    = await openClient(browser, 'newcomer')
	const result  = await page.evaluate(async () => {
		const { Collections }    = await import('/dist/client/collections.js')
		const { FieldAddresses } = await import('/dist/client/field-address.js')
		const { Journal }        = await import('/dist/client/journal.js')
		const { FormLifecycle }  = await import('/dist/client/lifecycle.js')
		const { fields }         = await import('/dist/client/plugins/fields/index.js')
		const { reconciliation } = await import('/dist/client/plugins/reconciliation/index.js')
		const { rows }           = await import('/dist/client/plugins/rows/index.js')
		const form = document.querySelector('form')
		const list = form.querySelector('#actors')
		list.innerHTML = '<li data-id="a"><input value="Saved A"></li><li data-id="b"><input value="Saved B"></li>'

		const [a, b]      = list.children
		const options     = [{ selector: '#actors' }]
		const collections = new Collections(form, options, 'newcomer')
		const addresses   = new FieldAddresses(form, collections)
		const journal     = new Journal()
		const { collection, field } = addresses.address(a.querySelector('input'))
		const lifecycle   = new FormLifecycle(
			form, 'newcomer', options, [reconciliation(), rows(), fields()], journal,
			() => { throw new Error('These snapshots should not suggest an association') },
			() => {}, () => {}, () => {}, () => undefined
		)

		const tx = (type, id, timestamp, data) => ({ client: 'author', id, data, timestamp, type })
		const add = (row, value) => tx('add-row', 'add-' + row, 1, {
			after: null, collection, row, values: { [field]: value }
		})
		const change = (row, value) => tx('field', 'edit-' + row, 2, {
			address: { collection, field, row }, value
		})
		const associate = (saved, row, timestamp) => tx('associate-rows', 'alias-' + saved + row, timestamp, {
			collection, first: 'key:' + saved, second: row
		})
		const read = () => ({
			a: a.querySelector('input').value,
			b: b.querySelector('input').value,
			count: list.children.length,
			preserved: a.parentElement === list && b.parentElement === list
		})
		const receive = (replay, ...transactions) => {
			for (const transaction of transactions) journal.add(transaction)
			lifecycle.receive(transactions, replay)
		}

		receive(true, add('x', 'Snapshot X'), add('y', 'Snapshot Y'), change('x', 'Edit X'), change('y', 'Edit Y'))
		const materialized = read()
		receive(false, associate('a', 'y', 5), associate('b', 'x', 6))
		const crossed = read()
		receive(false, associate('a', 'x', 3))
		const partial = read()
		const replayed = [...list.children].find(row => (row !== a) && (row !== b)).querySelector('input').value
		receive(false, associate('b', 'y', 4))
		const corrected = read()
		lifecycle.destroy()

		return { materialized, crossed, partial, replayed, corrected }
	})

	assert.deepEqual(result, {
		materialized: { a: 'Saved A', b: 'Saved B', count: 4, preserved: true },
		crossed: { a: 'Edit Y', b: 'Edit X', count: 2, preserved: true },
		partial: { a: 'Edit X', b: 'Saved B', count: 3, preserved: true },
		replayed: 'Edit Y',
		corrected: { a: 'Edit X', b: 'Edit Y', count: 2, preserved: true }
	})
})
