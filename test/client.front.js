import assert from 'node:assert/strict'
import test from 'node:test'
import { sync as serveSync } from '../dist/server/websocket.js'
import { errorsIn, eventually, observeWire, openBrowser, startDemo } from './browser-helpers.js'

const fixture = `
<form name="shared">
	<input id="text" value="initial"><input id="other" value="">
	<textarea id="notes">Draft</textarea>
	<input name="radio" value="red" type="radio" checked><input name="radio" value="blue" type="radio">
	<input name="switch" type="checkbox">
	<select id="multi" multiple><option value="one">Un</option><option value="two">Deux</option></select>
	<div id="editable" contenteditable="true">Original</div>
	<button type="reset">Reset</button>
</form>
<form name="other"><input id="independent" value="isolated"></form>
`

async function pages(
	t, count, plugins = ['fields', 'focus', 'hilight'], setup, { identities = ['alex', 'sam', 'camille', 'jo'], ...options } = {}
)
{
	const browser = await openBrowser(t)
	const demo = await startDemo(t, { '/fixture': fixture })
	const pages = await Promise.all(Array.from({ length: count }, () => browser.newPage()))
	errorsIn(t, ...pages)
	const wires = pages.map(observeWire)
	for (const [index, page] of pages.entries()) {
		const person = identities[index]
		await setup?.(page, index)
		await page.goto(demo.url + '/fixture?' + person + '#start')
		await page.evaluate(async ({ options, person, plugins }) => {
			const api = await import('/dist/client/index.js')
			window.fixture = api.sync({
				...options,
				plugins: plugins.map(plugin => api[plugin]()),
				server: '/@itrocks/sync?person=' + person
			})
		}, { options, person, plugins })
	}
	await eventually(() => wires.every(wire => wire.filter(message => message.type === 'history').length >= 2),
		'Every peer joins both independent sessions', () => wires)
	return { ...demo, pages, wires }
}

function pushes(wire, type)
{
	return wire.filter(message => (message.direction === 'out') && (message.type === 'push'))
		.flatMap(message => message.transactions).filter(transaction => transaction.type === type)
}

test('a reconnect alone keeps queued edits local until a peer joins and skips the remaining debounce', async t => {
	const { collaboration, pages: [first, peer], server, wires: [wire] } = await pages(
		t, 2, ['fields'], undefined, { debounce: 60_000 }
	)
	await eventually(() => wire.some(frame => frame.participants?.length === 2), 'Both editors are present')
	collaboration.close()
	await peer.evaluate(() => window.fixture.destroy())
	await first.locator('#text').fill('offline')

	const start       = wire.length
	const replacement = serveSync({ getUser: () => ({ id: 'alex', name: 'Alex' }), server })

	t.after(() => replacement.close())
	await eventually(() => wire.slice(start).filter(frame => frame.participants?.length === 1).length === 2,
		'The editor has rejoined both forms alone')
	await first.locator('#other').fill('alone')
	assert.deepEqual(pushes(wire, 'field'), [])

	await peer.evaluate(async () => {
		const { sync } = await import('/dist/client/index.js')
		window.fixture = sync()
	})
	await eventually(async () => (await peer.locator('#other').inputValue()) === 'alone', 'No debounce on arrival')
	assert.equal(await peer.locator('#text').inputValue(), 'offline')
	assert.deepEqual(pushes(wire, 'field').map(tx => tx.data.value), ['offline', 'alone'])
})

test('a sole editor keeps edits and presence local until another device joins the same form', async t => {
	const plugins = ['cursor', 'fields', 'focus', 'range']

	const { pages: [first], url, wires: [wire] } = await pages(t, 1, plugins)

	const peer = await first.context().browser().newPage()
	const text = first.locator('#text')

	errorsIn(t, peer)
	await eventually(() => wire.filter(frame => frame.type === 'presence').length === 2, 'Both forms are open')

	const sent   = () => wire.filter(frame => (frame.direction === 'out') && !['join', 'ping'].includes(frame.type))
	const settle = () => first.evaluate(() => new Promise(resolve => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
	}))

	await first.locator('#independent').fill('other form')
	await first.locator('#other').fill('second field')
	await text.fill('')
	await text.pressSequentially('draft')
	await text.evaluate(input => input.setSelectionRange(1, 4))
	await settle()
	assert.deepEqual(sent(), [])

	await peer.goto(url + '/fixture')
	const join = () => peer.evaluate(async plugins => {
		const api = await import('/dist/client/index.js')

		window.fixture = api.sync({
			plugins:  plugins.map(name => api[name]()),
			selector: 'form[name=shared]',
			server:   '/@itrocks/sync?person=alex'
		})
	}, plugins)

	await join()
	await eventually(async () => (await peer.locator('#text').inputValue()) === 'draft', 'The second device catches up')
	assert.equal(await peer.locator('#other').inputValue(), 'second field')
	assert.equal(await peer.locator('#independent').inputValue(), 'isolated')
	assert.deepEqual(pushes(wire, 'field').map(tx => tx.data.value), ['second field', 'draft'])
	await eventually(() => sent().length === 4, 'One batch and the current focus, cursor and selection')
	assert.deepEqual(sent().map(frame => frame.type).sort(), ['cursor', 'focus', 'push', 'range'])
	assert.equal(sent().find(frame => frame.type === 'cursor').position.offset, 4)
	assert.deepEqual(sent().find(frame => frame.type === 'range').selection.ranges, [{ start: 1, end: 4 }])

	await text.fill('live')
	await eventually(async () => (await peer.locator('#text').inputValue()) === 'live', 'Live edits continue')
	await text.evaluate(input => input.setSelectionRange(0, 2))
	await eventually(() => sent().some(frame => frame.selection?.ranges[0]?.end === 2), 'Selection is shared')

	const before = wire.length
	await peer.evaluate(() => window.fixture.destroy())
	await eventually(() => wire.slice(before).some(frame => frame.participants?.length === 1), 'Alone again')

	const count = sent().length
	await text.fill('next draft')
	await text.blur()
	await settle()
	assert.equal(sent().length, count)

	await join()
	await eventually(async () => (await peer.locator('#text').inputValue()) === 'next draft', 'Resumes a second time')
	await eventually(() => sent().slice(count).some(frame => frame.field === null), 'Old focus clears')
	assert.ok(sent().slice(count).some(frame => frame.position === null))
	assert.ok(sent().slice(count).some(frame => frame.selection === null))
})

test('personal model edits made alone take priority over a second device’s initial values', async t => {
	const browser = await openBrowser(t)
	const { url } = await startDemo(t, { '/draft': '<form><input name="note" data-sync-personal></form>' })

	async function open(person)
	{
		const page = await browser.newPage()
		const wire = observeWire(page)

		errorsIn(t, page)
		await page.goto(url + '/draft')
		await page.evaluate(async person => {
			const { syncModel } = await import('/dist/client/index.js')
			const input         = document.querySelector('input')

			window.model = syncModel(input.form, {
				apply(values)
				{
					input.value = values.note
				},
				endpoint: '/@itrocks/sync?person=' + person,
				read:     () => ({ note: input.value })
			})
			window.model.join('draft')
		}, person)
		await eventually(() => wire.some(frame => frame.type === 'presence'), 'Model is subscribed')

		return { page, wire }
	}

	const first = await open('alex')
	await first.page.evaluate(() => {
		document.querySelector('input').value = 'private'
		window.model.update({ note: 'private' })
	})
	const other = await open('sam')
	assert.deepEqual(pushes(first.wire, 'field'), [])

	const peer = await open('alex')
	await eventually(async () => (await peer.page.locator('input').inputValue()) === 'private', 'Personal edit arrives')
	assert.equal(await first.page.locator('input').inputValue(), 'private')
	assert.equal(await other.page.locator('input').inputValue(), '')
	assert.deepEqual(pushes(first.wire, 'field').map(tx => tx.data.value), ['private'])

	const late = await open('alex')
	assert.equal(await late.page.locator('input').inputValue(), 'private')
})

test('standard controls, selection, dynamic form, reset and author rendering synchronise without echo', async t => {
	const { pages: [first, second], wires: [firstWire, secondWire] } = await pages(t, 2)
	await second.locator('#text').focus()
	await second.locator('#text').evaluate(input => input.setSelectionRange(1, 3))
	await first.locator('#text').fill('fresh')
	await first.locator('#notes').fill('3 lines\nwith\nchanges')
	await first.locator('input[value=blue]').check()
	await first.locator('input[name=switch]').check()
	await first.locator('#multi').selectOption(['one', 'two'])
	await first.locator('#editable').fill('<b>literal text</b>')
	await eventually(async () => (await second.locator('#editable').innerText()) === '<b>literal text</b>',
		'Contenteditable text reaches its peer')
	assert.equal(await second.locator('#editable b').count(), 0)
	assert.equal(await second.locator('#text').inputValue(), 'fresh')
	assert.equal(await second.locator('#notes').inputValue(), '3 lines\nwith\nchanges')
	assert.deepEqual(await second.locator('#text').evaluate(input => [input.selectionStart, input.selectionEnd]), [1, 3])
	assert.equal(await second.locator('input[value=blue]').isChecked(), true)
	assert.equal(await second.locator('input[name=switch]').isChecked(), true)
	assert.deepEqual(await second.locator('#multi').evaluate(select => [...select.selectedOptions].map(option => option.value)),
		['one', 'two'])
	const tint = field => field.evaluate(input => input.style.backgroundColor)
	assert.equal(await tint(first.locator('#text')), '')
	assert.notEqual(await tint(second.locator('#text')), '')
	assert.equal(await second.locator('#independent').inputValue(), 'isolated')
	assert.equal(pushes(secondWire, 'field').length, 0)

	await Promise.all([first, second].map(page => page.evaluate(() => {
		const form = document.createElement('form')
		form.id = 'dynamic'
		form.innerHTML = '<input id="late" value="new">'
		document.body.append(form)
	})))
	await first.locator('#late').fill('dynamically attached')
	await eventually(async () => (await second.locator('#late').inputValue()) === 'dynamically attached', 'Late form is watched')

	await first.getByRole('button', { name: 'Reset' }).click()
	await eventually(async () => (await second.locator('#text').inputValue()) === 'initial'
		&& (await second.locator('input[value=red]').isChecked())
		&& (await second.locator('#multi').evaluate(select => select.selectedOptions.length)) === 0,
		'A native form reset is observed')
	for (const selector of ['#text', '#multi', 'input[value=red]', 'input[value=blue]']) {
		assert.equal(await tint(second.locator(selector)), '')
	}
	assert.ok(pushes(firstWire, 'field').length >= 8)
})

test('highlights track the last local value across edits by different users', async t => {
	const { pages: [alex, sam, camille, twin] } = await pages(t, 4, ['fields', 'hilight'], undefined, {
		identities: ['alex', 'sam', 'camille', 'sam']
	})
	const field = page => page.locator('#text')
	const tint  = page => field(page).evaluate(input => input.style.backgroundColor)
	const edit  = async (author, value) => {
		await field(author).fill(value)
		await eventually(async () => (await Promise.all([alex, sam, camille, twin].map(page => field(page).inputValue())))
			.every(current => current === value), 'All clients receive ' + value)
		assert.equal(await tint(author), '', 'A local edit is uncoloured')
	}

	await edit(alex, 'Alex’s first edit')
	const alexTint = await tint(sam)
	assert.ok(alexTint)
	await edit(camille, 'Camille’s edit')
	const camilleTint = await tint(sam)
	assert.ok(camilleTint)
	assert.notEqual(camilleTint, alexTint)
	await edit(alex, 'initial')
	assert.equal(await tint(sam), '', 'Another person restored the loaded value')

	await edit(alex, 'Alex’s second edit')
	assert.equal(await tint(sam), alexTint)
	await edit(sam, 'Sam’s reference')
	assert.equal(await tint(twin), '', 'A change in another tab of the same user is uncoloured')
	await edit(alex, 'Alex’s third edit')
	assert.equal(await tint(sam), alexTint)
	await edit(camille, 'initial')
	assert.equal(await tint(sam), camilleTint, 'The loaded value is no longer the reference')
	await edit(alex, 'Sam’s reference')
	assert.equal(await tint(sam), '', 'Another person restored the last local edit')
	assert.equal(await tint(twin), '')
})

test('debounce waits for an ACK per field while independent fields proceed and a lost ACK retries', async t => {
	let drop = true
	const { pages: [first, second], wires: [firstWire] } = await pages(t, 2, ['fields'], async (page, index) => {
		if (index) return
		await page.routeWebSocket('**/@itrocks/sync?*', client => {
			const server = client.connectToServer()
			server.onMessage(data => {
				const message = JSON.parse(data.toString())
				if (drop && (message.type === 'ack')) return
				client.send(data)
			})
		})
	})

	await first.locator('#text').fill('first')
	await eventually(async () => await second.locator('#text').inputValue() === 'first', 'First value is transmitted')
	const id = pushes(firstWire, 'field')[0].id
	await first.locator('#text').fill('intermediate')
	await first.locator('#text').fill('latest')
	await first.locator('#other').fill('independent')
	await eventually(async () => await second.locator('#other').inputValue() === 'independent', 'Other field is independent')
	assert.equal(await second.locator('#text').inputValue(), 'first')

	drop = false
	await eventually(() => pushes(firstWire, 'field').filter(transaction => transaction.id === id).length >= 2, 'ACK resends')
	await eventually(async () => await second.locator('#text').inputValue() === 'latest', 'Latest value follows the ACK')
	assert.ok(pushes(firstWire, 'field').every(transaction => transaction.data.value !== 'intermediate'))
})

test('slow delivery sends only the first and latest contenteditable values', { timeout: 15_000 }, async t => {
	const held  = []
	const probe = Promise.withResolvers()
	let   slow  = false
	const { pages: [first, second], wires: [wire] } = await pages(t, 2, ['fields'], async (page, index) => {
		if (index) return
		await page.routeWebSocket('**/@itrocks/sync?*', client => {
			const server = client.connectToServer()
			server.onMessage(data => {
				if (slow) {
					held.push(() => client.send(data))
					if (JSON.parse(data.toString()).type === 'pong') {
						probe.resolve()
					}
					return
				}
				client.send(data)
			})
		})
	})

	const edit = first.locator('#editable')
	const peer = second.locator('#editable')
	slow = true
	await edit.fill('first')
	await eventually(async () => await peer.innerText() === 'first', 'First value reached the other device')
	await edit.fill('second')
	await edit.fill('latest')
	await probe.promise
	assert.equal(pushes(wire, 'field').length, 1)
	assert.ok(held.length >= 2)

	slow = false
	for (const send of held) {
		send()
	}
	await eventually(async () => await peer.innerText() === 'latest', 'Latest value follows the delayed ACK')
	assert.deepEqual(pushes(wire, 'field').map(entry => entry.data.value), ['first', 'latest'])
})

test('local values survive a simultaneous disconnect, history loss, and removal before ACK', async t => {
	const { pages: [first, second], wires: [firstWire, secondWire], collaboration, server } = await pages(t, 2, ['fields'])
	await second.locator('#text').fill('superseded')
	await eventually(async () => await first.locator('#text').inputValue() === 'superseded', 'First value is shared')
	await second.locator('#text').fill('kept in the journal')
	await eventually(async () => await first.locator('#text').inputValue() === 'kept in the journal',
		'The replacement value is shared')
	await eventually(() => secondWire.filter(message => message.type === 'ack').length === 2,
		'Both values were acknowledged')
	const [superseded, latest] = pushes(secondWire, 'field')
	const latestAck = secondWire.filter(message => message.type === 'ack')[1]
	const proof     = latestAck.receipts[latest.id]
	const user      = secondWire.find(message => message.type === 'hello').user
	assert.match(proof, /^[a-f0-9]{64}$/)
	assert.equal(latestAck.transactions, undefined)

	const oldConnections = firstWire.filter(message => message.type === 'hello').length
	collaboration.close()
	await first.locator('#other').fill('queued before DOM removal')
	await first.locator('form[name=shared]').evaluate(form => form.remove())

	const replacement = serveSync({
		server,
		getUser: request => {
			const id = new URL(request.url, 'http://localhost').searchParams.get('person')
			return { id, name: id }
		}
	})
	t.after(() => replacement.close())
	await eventually(() => firstWire.filter(message => message.type === 'hello').length > oldConnections,
		'The detached outbox reconnects')
	await eventually(async () => await second.locator('#other').inputValue() === 'queued before DOM removal',
		'Pending value survives DOM loss')
	assert.equal(await second.locator('#text').inputValue(), 'kept in the journal')
	assert.ok(secondWire.some(message => (message.type === 'history') && message.missing?.length))
	await eventually(() => pushes(secondWire, 'field').length > 2, 'The surviving peer restores its journal')
	assert.deepEqual(pushes(secondWire, 'field'), [superseded, latest, { ...latest, proof, user }])
	assert.equal(await first.locator('form[name=shared]').count(), 0)
})

test('the browser console reports a green recovery once per outage, including after a failed start', async t => {
	const browser = await openBrowser(t)
	const { url, server } = await startDemo(t)
	const path = '/reconnect'
	const up = () => serveSync({ server, path, getUser: () => ({ id: 'alex', name: 'Alex' }) })
	let collaboration = up()
	t.after(() => collaboration.close())

	const page = await browser.newPage()
	const startup = await browser.newPage()
	errorsIn(t, page, startup)
	const logs = new Map([page, startup].map(client => {
		const messages = []
		client.on('console', message => {
			if ((message.type() === 'log') && message.text().includes('Websocket connection restored.')) {
				messages.push(message)
			}
		})
		return [client, messages]
	}))
	async function connect(client) {
		await client.goto(url + '/')
		await client.evaluate(async server => {
			const { sync } = await import('/dist/client/index.js')
			const log = console.log.bind(console)
			window.recoveryLogs = []
			console.log = (...args) => {
				if (String(args[0]).includes('Websocket connection restored.')) {
					window.recoveryLogs.push(args)
				}
				log(...args)
			}
			window.connectionStates = []
			window.collaboration = sync({
				server, plugins: [], onStatus: state => window.connectionStates.push(state)
			})
		}, path)
	}
	const states = client => client.evaluate(() => window.connectionStates)
	await connect(page)
	await eventually(async () => (await states(page)).at(-1) === 'connected', 'The first connection succeeds')
	assert.equal(logs.get(page).length, 0)

	collaboration.close()
	await connect(startup)
	for (const client of [page, startup]) {
		await eventually(async () => (await states(client)).filter(state => state === 'disconnected').length >= 2,
			'The WebSocket is unavailable for multiple attempts')
		assert.equal(logs.get(client).length, 0)
	}
	collaboration = up()
	for (const client of [page, startup]) {
		await eventually(async () => (await states(client)).at(-1) === 'connected', 'The WebSocket returns')
		await eventually(() => logs.get(client).length > 0, 'The browser logged recovery')
		assert.equal(logs.get(client).length, 1)
		const [[message, style]] = await client.evaluate(() => window.recoveryLogs)
		assert.equal(message, '%c[@itrocks/sync] Websocket connection restored.')
		assert.match(style, /color: #14532d; background-color: #dcfce7/)
		await client.evaluate(() => window.collaboration.destroy())
		assert.equal(logs.get(client).length, 1)
	}
})

test('focus reports multiple peers, deduplicates a user and removes disconnected indicators', async t => {
	const { pages: [first, second, third, twin] } = await pages(
		t, 4, ['focus'], undefined, { identities: ['alex', 'sam', 'camille', 'sam'] }
	)
	const frame = first.locator('.itrocks-sync-focus')
	await second.locator('#text').focus()
	await third.locator('#text').focus()
	await twin.locator('#text').focus()
	await eventually(async () => await frame.locator('.itrocks-sync-badge').count() === 2, 'Two peers have focus')
	assert.match(await frame.evaluate(node => node.style.backgroundImage), /repeating-linear-gradient/)
	assert.deepEqual((await frame.locator('.itrocks-sync-badge').evaluateAll(nodes => nodes.map(node => node.title))).sort(),
		['Camille Laurent', 'Sam Rivera'])
	await second.close()
	await eventually(async () => await frame.locator('.itrocks-sync-badge').count() === 2, 'Same user remains present')
	await third.close()
	await eventually(async () => await frame.locator('.itrocks-sync-badge').count() === 1, 'Closed page has no focus badge')
	await twin.locator('#text').blur()
	await eventually(async () => await frame.count() === 0, 'Blur clears remote focus')
	assert.equal(await first.locator('#text').inputValue(), 'initial')
})

test('focus stays cleared when the window blurs and another field receives DOM focus', async t => {
	const { pages: [first, second], wires: [wire] } = await pages(t, 2)
	const badge = second.locator('.itrocks-sync-badge')
	await first.locator('#text').focus()
	await badge.waitFor()

	await first.evaluate(() => window.dispatchEvent(new Event('blur')))
	await badge.waitFor({ state: 'detached' })
	assert.equal(await first.locator('#text').evaluate(input => input === document.activeElement), true)
	const blurred = wire.length
	await first.locator('#other').focus()
	await first.locator('#other').evaluate(input => {
		input.value = 'updated in the background'
		input.dispatchEvent(new Event('input', { bubbles: true }))
	})
	await eventually(async () => (await second.locator('#other').inputValue()) === 'updated in the background',
		'Background updates still synchronise')
	assert.equal(wire.slice(blurred).some(message =>
		(message.direction === 'out') && (message.type === 'focus') && (message.field !== null)), false)
	assert.equal(await badge.count(), 0)

	await first.evaluate(() => window.dispatchEvent(new Event('focus')))
	await badge.waitFor()
	const outline = second.locator('.itrocks-sync-focus')
	await eventually(async () => {
		assert.deepEqual(await outline.boundingBox(), await second.locator('#other').boundingBox())
		return true
	}, 'The restored focus frame is positioned on the newly focused field')
})

test('250 edits in a 500-field form avoid whole-form control scans', async t => {
	const browser = await openBrowser(t)
	const fields = Array.from({ length: 500 }, (_, index) => '<input name="field-' + index + '">').join('')
	const { url } = await startDemo(t, { '/large-form': '<form id="large">' + fields + '</form>' })
	const page = await browser.newPage()
	errorsIn(t, page)
	await page.goto(url + '/large-form')
	const scans = await page.evaluate(async () => {
		const api = await import('/dist/client/index.js')
		const form = document.querySelector('form')
		const query = form.querySelectorAll.bind(form)
		let scans = 0
		form.querySelectorAll = selector => {
			if (selector.startsWith('input, select, textarea')) scans ++
			return query(selector)
		}
		const live = api.sync({ plugins: [api.fields()], debounce: 100 })
		await Promise.resolve()
		const baseline = scans
		const input = form.elements.namedItem('field-250')
		for (let index = 0; index < 250; index ++) {
			input.value = String(index)
			input.dispatchEvent(new Event('input', { bubbles: true }))
			await Promise.resolve()
		}
		live.destroy()
		return scans - baseline
	})
	assert.ok(scans <= 1, 'Expected field changes to use the address index, observed ' + scans + ' scans')
})

test('paired inputs share values and edit tints follow the same surface as focus', async t => {
	const markup = `<form id="paired">
		<table><tbody><tr>
		<td id="cell" style="width: 280px; background-color: mintcream">
		<input type="hidden" name="person_id" value="12">
		<input class="pair" style="border: 0; width: 50px" value="Ada">
		<input name="extra" style="border: 0; width: 50px"></td>
		<td><input name="regular" style="border: 1px solid black"></td>
		</tr></tbody></table>
		<ul><li id="entry"><span id="shell" style="border-bottom: 1px solid black; display: inline-block">
		<input class="pair" name="genre" style="border: 1px solid transparent" value="Comedy">
		<input type="hidden" name="genre_id" value="5"></span>
		<textarea id="list-note" style="border: 0"></textarea></li></ul>
		<input type="hidden" name="token" value="local"><input name="other">
	</form>`
	const browser = await openBrowser(t)
	const { url } = await startDemo(t, { '/pairs': markup })
	const first   = await browser.newPage()
	const second  = await browser.newPage()
	const third   = await browser.newPage()
	errorsIn(t, first, second, third)
	const wires = [first, second, third].map(observeWire)
	for (const [index, page] of [first, second, third].entries()) {
		await page.goto(url + '/pairs')
		await page.evaluate(async name => {
			const { fields, focus, hilight, sync } = await import('/dist/client/index.js')
			const inputPairs = {
				selector: '.pair',
				applied(input) {
					input.dataset.appliedId = input.parentElement.querySelector('input[type=hidden]').value
				}
			}
			sync({ inputPairs, plugins: [fields(), focus(), hilight()], server: '/@itrocks/sync?person=' + name })
		}, ['alex', 'sam', 'camille'][index])
	}
	await eventually(() => wires.every(wire => wire.some(message => message.type === 'history')), 'Both peers join')
	const outline  = second.locator('.itrocks-sync-focus')
	const tint     = locator => locator.evaluate(element => element.style.backgroundColor)
	const surfaces = [
		['#cell .pair', '#cell', 'Grace'],
		['#shell .pair', '#shell', 'Drama'],
		['#list-note', '#entry', 'List note'],
		['[name=regular]', '[name=regular]', 'Bordered field']
	]
	for (const [field, target, value] of surfaces) {
		await first.locator(field).focus()
		const expected = await second.locator(target).boundingBox()
		await eventually(async () => JSON.stringify(await outline.boundingBox()) === JSON.stringify(expected),
			'Focus frame follows ' + target)
		await first.locator(field).fill(value)
		await eventually(async () => (await tint(second.locator(target))).startsWith('color-mix('),
			'Edit tint follows ' + target)
		if (field !== target) {
			assert.equal(await tint(second.locator(field)), '')
		}
	}
	await first.locator('#cell .pair').fill('Grace')
	await first.locator('[name=person_id]').evaluate(input => { input.value = '34' })
	await eventually(async () => (await second.locator('[name=person_id]').inputValue()) === '34', 'The hidden ID arrives')
	assert.equal(await second.locator('#cell .pair').inputValue(), 'Grace')
	assert.equal(await second.locator('#cell .pair').getAttribute('data-applied-id'), '34')
	assert.deepEqual(pushes(wires[0], 'field').at(-1).data.value, ['Grace', '34'])
	await first.locator('[name=token]').evaluate(input => { input.value = 'private' })
	await first.locator('#shell .pair').fill('Drama')
	await first.locator('[name=genre_id]').evaluate(input => { input.value = '7' })
	await eventually(async () => (await second.locator('[name=genre_id]').inputValue()) === '7', 'The second pair arrives')
	assert.equal(await second.locator('#shell .pair').inputValue(), 'Drama')
	assert.equal(await second.locator('[name=token]').inputValue(), 'local')
	assert.equal(pushes(wires[1], 'field').length, 0)

	const cell     = second.locator('#cell')
	const original = await tint(cell)
	const extra    = second.locator('[name=extra]')
	await extra.fill('Local edit in the same cell')
	await eventually(async () => (await third.locator('[name=extra]').inputValue()) === 'Local edit in the same cell',
		'The neighbouring field changes')
	assert.equal(await tint(cell), original, 'A local edit does not hide another field’s tint')
	await third.locator('[name=extra]').fill('Remote edit in the same cell')
	await eventually(async () => (await tint(cell)) !== original, 'The newest remote edit supplies the cell colour')
	await extra.evaluate(control => control.remove())
	await eventually(async () => (await tint(cell)) === original, 'Removing a field restores the other edit’s tint')
	await cell.locator('.pair').evaluate(control => control.remove())
	await eventually(async () => (await tint(cell)) === 'mintcream', 'Removing both fields restores the original background')
})

test('partial DOM replacement recovers the same form history while a different path starts a separate session', async t => {
	const { pages: [first, second], wires } = await pages(t, 2, ['fields'])
	await first.locator('#text').fill('survives replacement')
	await eventually(async () => await second.locator('#text').inputValue() === 'survives replacement', 'Both peers agree')
	await first.locator('form[name=shared]').evaluate(form => {
		const replacement = document.createElement('form')
		replacement.name = form.name
		replacement.innerHTML = '<input id="text" value="reloaded from the host">'
		form.replaceWith(replacement)
	})
	await eventually(async () => await first.locator('#text').inputValue() === 'survives replacement', 'Replacement replays history')

	await first.evaluate(() => {
		history.pushState(null, '', '/another-form-namespace?fresh#fragment')
		const form = document.querySelector('form[name=shared]')
		const fresh = form.cloneNode(true)
		fresh.querySelector('input').value = 'fresh host value'
		form.replaceWith(fresh)
	})
	await eventually(() => wires[0].some(message => (message.type === 'history') && message.session.includes('/another-form-namespace')),
		'New path is a different session')
	await first.locator('#text').fill('new path edit')
	assert.equal(await second.locator('#text').inputValue(), 'survives replacement')
})

test('prepares field edits immediately by default and waits for a configured debounce', async t => {
	for (const [name, options, value] of [
		['default', {}, 'value at input event'],
		['configured delay', { debounce: 100 }, 'value at transmission']
	]) {
		await t.test(name, async t => {
			const { pages: [first, second] } = await pages(t, 2, ['fields'], undefined, options)
			await first.locator('#other').evaluate(input => {
				input.value = 'value at input event'
				input.dispatchEvent(new Event('input', { bubbles: true }))
				input.value = 'value at transmission'
			})
			await eventually(async () => await second.locator('#other').inputValue() === value,
				'Prepared write uses the value at the expected time')
		})
	}
})

test('echo suppression preserves pending local mutations and releases the observation on stop', async t => {
	const browser = await openBrowser(t)
	const { url } = await startDemo(t, { '/observation': '<form></form>' })
	const page = await browser.newPage()
	await page.goto(url + '/observation')
	const seen = await page.evaluate(async () => {
		const { Observation } = await import('/dist/client/observation.js')
		const form = document.querySelector('form')
		const seen = []
		const observer = new Observation(form, records => {
			seen.push(...records.flatMap(record => Array.from(record.addedNodes, node => node.textContent)))
		})
		form.append('local before')
		observer.mute(() => form.append('remote apply'))
		form.append('local after')
		await Promise.resolve()
		observer.stop()
		form.append('after stop')
		await Promise.resolve()
		return seen
	})
	assert.deepEqual(seen, ['local before', 'local after'])
})

test('model fields follow their markup across accounts and keep undeclared values local', async t => {
	const browser = await openBrowser(t)
	const { url } = await startDemo(t, {
		'/model': `
			<article>
				<header data-sync-personal="start pausedAt"></header>
				<form><input name="subject"></form>
				<form data-sync-personal><textarea name="note"></textarea></form>
				<div data-property="activity" data-sync-personal></div>
			</article>`
	})
	const devices = await Promise.all(['alex', 'alex', 'sam'].map(async person => {
		const page = await browser.newPage()
		errorsIn(t, page)
		const wire = observeWire(page)
		await page.goto(url + '/model')
		await page.evaluate(async person => {
			const { syncModel } = await import('/dist/client/index.js')
			window.values = {}
			window.model  = syncModel(document.querySelector('article'), {
				apply:    values => Object.assign(window.values, values),
				endpoint: '/@itrocks/sync?person=' + person,
				read:     () => ({})
			})
			window.model.join('work')
		}, person)
		return { page, wire }
	}))
	const [first, second, other] = devices
	await eventually(
		() => devices.every(({ wire }) => wire.filter(frame => frame.type === 'history').length === 2),
		'Each device joins the shared and personal sessions'
	)
	const edits = { activity: 'review', note: 'private draft', pausedAt: 123, start: 0, subject: 'shared' }
	await first.page.evaluate(values => window.model.update({ ...values, local: 'local value' }), edits)
	await eventually(
		async () => second.page.evaluate(() => (window.values.note === 'private draft') && !!window.values.subject),
		'The same person receives both parts'
	)
	await eventually(async () => other.page.evaluate(() => !!window.values.subject), 'Other people receive the subject')
	assert.deepEqual(await second.page.evaluate(() => window.values), edits)
	assert.deepEqual(await other.page.evaluate(() => window.values), { subject: 'shared' })
	assert.ok(!JSON.stringify(other.wire).includes('private draft'))
	assert.ok(!JSON.stringify(first.wire).includes('local value'))
})

test('personal fields follow the same account only, including after reconnecting', async t => {
	const { pages: [first, second, other], wires } = await pages(
		t, 3, ['fields', 'focus', 'cursor', 'range'],
		page => page.addInitScript(() => {
			document.addEventListener('DOMContentLoaded', () => {
				document.querySelector('#notes').setAttribute('data-sync-personal', '')
			})
		}),
		{ identities: ['alex', 'alex', 'sam'] }
	)
	await first.locator('#notes').fill('Private draft')
	await first.locator('#text').fill('Shared subject')
	await eventually(async () => (await second.locator('#notes').inputValue()) === 'Private draft', 'Other device')
	await eventually(async () => (await other.locator('#text').inputValue()) === 'Shared subject', 'Other author')
	assert.equal(await other.locator('#notes').inputValue(), 'Draft')
	await other.locator('#notes').fill('Independent note')
	await second.evaluate(() => window.fixture.destroy())
	await second.evaluate(async () => {
		document.querySelector('#notes').value = ''
		const { sync } = await import('/dist/client/index.js')
		window.fixture = sync({ server: '/@itrocks/sync?person=alex' })
	})
	await eventually(async () => (await second.locator('#notes').inputValue()) === 'Private draft', 'Personal history')
	assert.ok(!JSON.stringify(wires[2]).includes('Private draft'))
	assert.ok(!JSON.stringify(wires[1]).includes('Independent note'))
})
