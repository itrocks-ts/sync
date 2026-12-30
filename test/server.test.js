import assert              from 'node:assert/strict'
import { spawn }           from 'node:child_process'
import { randomUUID }      from 'node:crypto'
import { once }            from 'node:events'
import { createServer }    from 'node:http'
import { createInterface } from 'node:readline'
import { test }            from 'node:test'
import { fileURLToPath }   from 'node:url'
import WebSocket           from 'ws'

import { createSyncServer } from '../dist/server/index.js'
import { sync }            from '../dist/server/websocket.js'

const form = 'https://host.test/person/123#contact'

class Client
{

	messages = []

	constructor(url, name, options)
	{
		this.socket = new WebSocket(url, { headers: { 'x-user': name }, ...options })
		this.socket.on('message', message => this.messages.push(JSON.parse(message.toString())))
	}

	async close()
	{
		if (this.socket.readyState === WebSocket.CLOSED) return

		const closed = once(this.socket, 'close')

		this.socket.close()
		await closed
	}

	async join(session = form, known = [], structuredPresence = undefined)
	{
		this.send({ type: 'join', session, known, structuredPresence })
		return this.take('history', message => message.session === session)
	}

	async ping()
	{
		this.send({ type: 'ping', sent: 42 })

		const { sent, time } = await this.take('pong')

		assert.equal(sent, 42)
		assert.ok(Math.abs(time - Date.now()) < 3000)
	}

	send(message)
	{
		this.socket.send(JSON.stringify(message))
	}

	async take(type, matches = () => true)
	{
		const signal = AbortSignal.timeout(3000)

		while (true) {
			const index = this.messages.findIndex(message => (message.type === type) && matches(message))

			if (index >= 0) {
				return this.messages.splice(index, 1)[0]
			}

			await once(this.socket, 'message', { signal })
		}
	}

}

async function openEndpoint(t, options = {})
{
	const server   = createServer()
	const endpoint = sync({
		server,
		getUser(request) {
			const name = request.headers['x-user']

			if (name) {
				return { id: name.toLowerCase(), name }
			}
		},
		...options
	})
	const clients  = []

	t.after(async () => {
		endpoint.close()
		await Promise.all(clients.map(client => client.close()))
		await new Promise(resolve => server.close(resolve))
	})

	server.listen(0, '127.0.0.1')
	await once(server, 'listening')

	return async (name, options) => {
		const client = new Client(`ws://127.0.0.1:${server.address().port}/@itrocks/sync`, name, options)

		clients.push(client)
		await once(client.socket, 'open')
		return client
	}
}

function transaction(timestamp, data)
{
	return {
		client:    'logical-client',
		data,
		id:        randomUUID(),
		timestamp,
		type:      'opaque-operation',
		user:      { id: 'forged', name: 'Unauthenticated User' }
	}
}

test('the standalone command listens on the requested port and shares edits between guests', async t =>
{
	const program = fileURLToPath(new URL('../dist/server/cli.js', import.meta.url))
	const child   = spawn(process.execPath, [program, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] })
	const exited  = once(child, 'close')
	const lines   = createInterface({ input: child.stdout })
	t.after(async () => {
		lines.close()
		child.kill()
		await exited
	})

	const [address] = await once(lines, 'line', { signal: AbortSignal.timeout(3000) })
	const url = address.match(/ws:\/\/127\.0\.0\.1:[1-9]\d*\/@itrocks\/sync$/)?.[0]
	assert.ok(url)
	assert.equal((await fetch(new URL('/', url.replace('ws:', 'http:')))).status, 404)

	const first  = new Client(url, 'Ignored')
	const second = new Client(url, 'Ignored')
	t.after(() => Promise.all([first.close(), second.close()]))
	const [author, peer] = await Promise.all([first.take('hello'), second.take('hello')])
	assert.notEqual(author.user.id, peer.user.id)
	assert.notEqual(author.user.name, peer.user.name)
	await Promise.all([first.join(), second.join()])

	first.send({ type: 'push', session: form, transactions: [transaction(Date.now(), 'Shared edit')] })
	const { transactions } = await second.take('transactions')
	assert.equal(transactions[0].data, 'Shared edit')
	assert.deepEqual(transactions[0].user, author.user)
})

test('the standalone command accepts a custom WebSocket path', async t =>
{
	const program = fileURLToPath(new URL('../dist/server/cli.js', import.meta.url))
	const child = spawn(process.execPath, [program, '--port', '0', '--path', '/collaboration'], {
		stdio: ['ignore', 'pipe', 'inherit']
	})
	const exited = once(child, 'close')
	const lines = createInterface({ input: child.stdout })
	t.after(async () => {
		lines.close()
		child.kill()
		await exited
	})

	const [address] = await once(lines, 'line', { signal: AbortSignal.timeout(3000) })
	const url = address.match(/ws:\/\/127\.0\.0\.1:[1-9]\d*\/collaboration$/)?.[0]
	assert.ok(url)
	const client = new Client(url, 'Ignored')
	t.after(() => client.close())
	assert.equal((await client.take('hello')).user.name, 'Guest 1')
	const defaultURL = new URL('/@itrocks/sync', url)
	const refused = new WebSocket(defaultURL)
	await once(refused, 'error', { signal: AbortSignal.timeout(3000) })
})

test('authorizes asynchronous joins before processing queued writes or focus', async t =>
{
	let release
	let started

	const entered = new Promise(resolve => { started = resolve })
	const allowed = new Promise(resolve => { release = resolve })
	const connect = await openEndpoint(t, {
		async authorizeSession({ request, session, user }) {
			assert.equal(request.headers['x-user'], user.name)
			assert.equal(session, form)
			if (user.id === 'mallory') {
				started()
				return allowed
			}
			return true
		}
	})
	const alice   = await connect('Alice')
	const mallory = await connect('Mallory')

	await alice.join()
	mallory.send({ type: 'join', session: form, known: [] })
	mallory.send({ type: 'push', session: form, transactions: [transaction(2, 'forged')] })
	mallory.send({ type: 'focus', session: form, field: 'email' })
	mallory.send({ type: 'cursor', session: form, position: { field: 'email', offset: 2 } })
	mallory.send({ type: 'range', session: form, selection: { field: 'email', ranges: [{ start: 0, end: 2 }] } })
	await entered
	release(false)
	await mallory.take('denied')
	await mallory.ping()
	await alice.ping()

	assert.equal(mallory.messages.some(message => ['history', 'ack', 'presence'].includes(message.type)), false)
	assert.equal(alice.messages.some(message => message.type === 'transactions'), false)
	assert.equal(alice.messages.some(message => ['cursor', 'range'].includes(message.type)), false)
	assert.equal(alice.messages.some(message => message.participants?.some(person => person.user.id === 'mallory')), false)
})

test('broadcasts presence immediately and removes it after blur, leave and disconnect', async t =>
{
	const connect = await openEndpoint(t)
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const bob2    = await connect('Bob')
	const bobId   = (await bob.take('hello')).client
	const bob2Id  = (await bob2.take('hello')).client

	assert.notEqual(bobId, bob2Id)

	await alice.join()
	await bob.join()
	await bob2.join()

	bob.send({ type: 'focus', session: form, field: 'email' })
	bob2.send({ type: 'focus', session: form, field: 'email' })

	const focused = await alice.take('presence', message => message.participants
		.filter(person => person.field === 'email').length === 2)

	assert.deepEqual(focused.participants.filter(person => person.field).map(person => person.user.id), ['bob', 'bob'])

	bob.send({ type: 'focus', session: form, field: null })
	await alice.take('presence', message => message.participants.some(person => (person.client === bobId) && !person.field)
		&& message.participants.some(person => (person.client === bob2Id) && person.field))

	bob.send({ type: 'leave', session: form })
	await alice.take('presence', message => (message.participants.length === 2)
		&& message.participants.some(person => person.client === bob2Id))

	await bob2.close()
	await alice.take('presence', message => message.participants.length === 1)
})

test('shares cursor and range independently with room peers and late arrivals', async t =>
{
	const connect = await openEndpoint(t)
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const other   = await connect('Other')
	const id      = (await bob.take('hello')).client
	await alice.join()
	await bob.join()
	await other.join(form + '-other')

	const position = { field: '["","","id:title"]', offset: 2 }
	const sendCursor = position => bob.send({ type: 'cursor', session: form, position })
	const sendRange = selection => bob.send({ type: 'range', session: form, selection })
	sendCursor({ ...position, offset: -1 })
	sendCursor({ ...position, offset: 2.5 })
	sendCursor(position)
	sendCursor(position)
	assert.deepEqual(await alice.take('cursor'), { type: 'cursor', session: form, client: id, position })
	await bob.ping()
	await alice.ping()
	assert.equal(alice.messages.some(message => message.type === 'cursor'), false)
	assert.equal(bob.messages.some(message => message.type === 'cursor'), false)
	assert.equal(other.messages.some(message => message.type === 'cursor'), false)

	const multiple = { field: position.field, ranges: [{ start: 2, end: 5 }, { start: 9, end: 13 }] }
	sendRange({ ...multiple, ranges: null })
	sendRange({ ...multiple, ranges: [{ start: 9, end: 5 }] })
	sendRange({ ...multiple, ranges: [{ start: 1, end: 3.5 }] })
	sendRange(multiple)
	sendRange(multiple)
	assert.deepEqual(await alice.take('range'), { type: 'range', session: form, client: id, selection: multiple })
	await other.ping()
	assert.equal(other.messages.some(message => message.type === 'range'), false)

	const changed = { ...multiple, ranges: [multiple.ranges[0], { start: 9, end: 14 }] }
	sendRange(changed)
	assert.deepEqual((await alice.take('range')).selection, changed)
	sendCursor(null)
	assert.equal((await alice.take('cursor')).position, null)
	const late = await connect('Late')
	assert.deepEqual((await late.join()).transactions, [])
	const list = await late.take('presence')
	const participant = list.participants.find(person => person.client === id)
	assert.equal(participant.cursor, undefined)
	assert.deepEqual(participant.range, changed)
	sendCursor(position)
	assert.deepEqual((await late.take('cursor')).position, position)
	sendRange(null)
	assert.equal((await late.take('range')).selection, null)
})

test('exchanges structured presence fields with new peers and keeps legacy peers compatible', async t =>
{
	const connect = await openEndpoint(t)
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const legacy  = await connect('Legacy')
	const { client, structuredPresence } = await alice.take('hello')
	assert.equal(structuredPresence, true)
	await alice.join(form, [], true)
	await bob.join(form, [], true)
	await legacy.join()

	const field     = { collection: 'items', row: 'key:first', field: 'name:.title' }
	const legacyKey = '["items","key:first","name:.title"]'
	const position  = { field, offset: 2 }
	const selection = { field, ranges: [{ start: 2, end: 5 }] }
	alice.send({ type: 'focus', session: form, field })
	alice.send({ type: 'cursor', session: form, position: { field: { field: 42 }, offset: 2 } })
	alice.send({ type: 'cursor', session: form, position })
	alice.send({ type: 'range', session: form, selection })
	assert.deepEqual((await bob.take('cursor')).position, position)
	assert.deepEqual((await legacy.take('cursor')).position, { ...position, field: legacyKey })
	assert.deepEqual((await bob.take('range')).selection, selection)
	assert.deepEqual((await legacy.take('range')).selection, { ...selection, field: legacyKey })

	const late = await connect('Late')
	await late.join(form, [], true)
	assert.deepEqual((await late.take('presence')).participants.find(person => person.client === client), {
		client, cursor: position, field, range: selection, user: { id: 'alice', name: 'Alice' }
	})
	legacy.send({ type: 'cursor', session: form, position: { field: legacyKey, offset: 3 } })
	assert.deepEqual((await bob.take('cursor')).position, { field, offset: 3 })
})

test('compacts field writes before broadcasting and replaying history while acknowledging every UUID', async t =>
{
	const connect = await openEndpoint(t)
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const field   = (id, timestamp) => ({
		...transaction(timestamp, { address: { field: 'name' }, value: id }), id, type: 'field'
	})
	const first   = field('first', 0)
	const writes  = Array.from({ length: 998 }, (_, index) => field('write-' + index, index + 1))
	const winner  = field('winner', 1000)
	const tied    = field('older-id', winner.timestamp)
	const latest  = [...writes, winner, tied]

	await alice.join()
	await bob.join()
	alice.send({ type: 'push', session: form, transactions: [first] })
	const initial = await alice.take('ack')
	assert.deepEqual(initial.receipts, { [first.id]: (await bob.take('transactions')).transactions[0].proof })

	alice.send({ type: 'push', session: form, transactions: latest })
	const ack  = await alice.take('ack')
	const live = await bob.take('transactions')
	assert.deepEqual(Object.keys(ack.receipts), latest.map(write => write.id))
	assert.deepEqual(live.transactions.map(write => write.id), [winner.id])

	alice.send({ type: 'push', session: form, transactions: [first, tied] })
	assert.deepEqual(Object.keys((await alice.take('ack')).receipts), [first.id, tied.id])
	await bob.ping()
	assert.equal(bob.messages.some(message => message.type === 'transactions'), false)

	const newcomer = await connect('Newcomer')
	assert.deepEqual((await newcomer.join()).transactions, live.transactions)
	assert.equal(live.transactions[0].user.name, 'Alice')
	assert.deepEqual((await newcomer.join(form, [winner.id])).transactions, [])
})

test('compact acknowledgements reuse the local transaction and send the stored copy only for a conflict', async t =>
{
	const connect = await openEndpoint(t)
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const edit    = transaction(10, { address: { field: 'notes' }, value: 'a'.repeat(10_000) })

	await alice.join()
	await bob.join()
	alice.send({ type: 'push', session: form, transactions: [edit] })

	const { transactions: [signed] } = await bob.take('transactions')
	const compact = { type: 'ack', session: form, receipts: { [edit.id]: signed.proof } }
	assert.deepEqual(await alice.take('ack'), compact)

	alice.send({ type: 'push', session: form, transactions: [edit, edit] })
	assert.deepEqual(await alice.take('ack'), compact)

	bob.send({ type: 'push', session: form, transactions: [edit] })
	assert.deepEqual(await bob.take('ack'), {
		type: 'ack', session: form, receipts: { [edit.id]: [signed.proof, signed.user] }
	})

	const other = transaction(11, 'other edit')
	bob.send({ type: 'push', session: form, transactions: [{ ...edit, data: 'different' }, other] })
	const { transactions: [forwarded] } = await alice.take('transactions')
	assert.deepEqual(await bob.take('ack'), {
		type: 'ack', session: form, receipts: { [other.id]: forwarded.proof }, transactions: [signed]
	})

	alice.send({ type: 'leave', session: form })
	bob.send({ type: 'leave', session: form })
	await Promise.all([alice.ping(), bob.ping()])
	assert.deepEqual((await bob.join(form, [edit.id])).missing, [edit.id])
	bob.send({ type: 'push', session: form, transactions: [signed] })
	assert.deepEqual(await bob.take('ack'), { type: 'ack', session: form, receipts: { [edit.id]: null } })
	assert.deepEqual((await alice.join()).transactions, [signed])
})

test('deduplicates retransmission and restores a sorted journal from partial client histories', async t =>
{
	const connect = await openEndpoint(t, { replaySecret: 'test-only-secret' })
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const recent  = transaction(20, { new: 20 })
	const old     = transaction(10, ['old', 10])

	await alice.join()
	await bob.join()
	alice.send({ type: 'push', session: form, transactions: [recent, old, recent] })

	const first = await bob.take('transactions')

	assert.equal('recovered' in first, false)
	assert.deepEqual(first.transactions.map(tx => tx.id), [old.id, recent.id])
	assert.deepEqual(first.transactions.map(tx => tx.data), [old.data, recent.data])
	assert.ok(first.transactions.every(tx => (tx.user.id === 'alice') && (tx.proof.length === 64)))
	assert.equal(alice.messages.some(message => message.type === 'transactions'), false)

	const initialAck = await alice.take('ack')

	assert.deepEqual(initialAck.receipts, { [recent.id]: first.transactions[1].proof, [old.id]: first.transactions[0].proof })

	// Alice reconnects with her pre-acknowledgment journal.
	await alice.close()

	const reconnect = await connect('Alice')

	assert.deepEqual(await reconnect.join(form, [recent.id]), {
		type: 'history', session: form, transactions: [first.transactions[0]], missing: []
	})

	reconnect.send({ type: 'push', session: form, transactions: [recent] })

	const repeated = await reconnect.take('ack')

	assert.deepEqual(repeated.receipts, { [recent.id]: first.transactions[1].proof })

	await bob.ping()
	assert.equal(bob.messages.some(message => message.type === 'transactions'), false)

	reconnect.send({ type: 'leave', session: form })
	bob.send({ type: 'leave', session: form })
	await Promise.all([reconnect.ping(), bob.ping()])

	const recovery = await bob.join(form, [old.id, old.id])

	assert.deepEqual(recovery.transactions, [])
	assert.deepEqual(recovery.missing, [old.id])

	bob.send({ type: 'push', session: form, transactions: [first.transactions[0]] })
	assert.deepEqual((await bob.take('ack')).receipts, { [old.id]: null })

	const partial = await reconnect.join(form, [recent.id])

	assert.deepEqual(partial.transactions, [first.transactions[0]])
	assert.deepEqual(partial.missing, [recent.id])

	const fresh = transaction(30, 'offline edit')

	reconnect.send({ type: 'push', session: form, transactions: [fresh, first.transactions[1]] })

	const restored = await bob.take('transactions')
	const live     = await bob.take('transactions')

	assert.equal(restored.recovered, true)
	assert.deepEqual(restored.transactions, [first.transactions[1]])
	assert.equal('recovered' in live, false)
	assert.deepEqual(live.transactions.map(tx => tx.id), [fresh.id])
})

test('generic transport cleans up a disconnected socket that is awaiting authorization', async () =>
{
	const messages = []
	let receive
	let disconnected
	let release
	let started

	const entered = new Promise(resolve => { started = resolve })
	const allowed = new Promise(resolve => { release = resolve })
	const core    = createSyncServer({
		getUser: () => ({ id: 'alice', name: 'Alice' }),
		authorizeSession() {
			started()
			return allowed
		}
	})

	core.connect({
		close() {},
		onClose: callback => { disconnected = callback },
		onMessage: callback => { receive = callback },
		send: data => messages.push(JSON.parse(data))
	}, {})

	receive(JSON.stringify({ type: 'join', session: form, known: [] }))
	await entered
	disconnected()
	release(true)
	await new Promise(resolve => setImmediate(resolve))

	assert.deepEqual(messages.map(message => message.type), ['hello'])

	core.close()
})

test('heartbeat removes a WebSocket that stops answering pings', async t =>
{
	t.mock.timers.enable({ apis: ['setInterval'] })

	const connect    = await openEndpoint(t)
	const responsive = await connect('Alice')
	const silent     = await connect('Bob', { autoPong: false })

	await responsive.join()
	await responsive.take('presence', message => message.participants.length === 1)
	await silent.join()
	await responsive.take('presence', message => message.participants.length === 2)

	const receivedPing = once(silent.socket, 'ping', { signal: AbortSignal.timeout(3000) })

	t.mock.timers.tick(30_000)
	await receivedPing
	await responsive.ping()

	const closed = once(silent.socket, 'close', { signal: AbortSignal.timeout(3000) })

	t.mock.timers.tick(30_000)
	assert.equal((await closed)[0], 1006)
	await responsive.take('presence', message => message.participants.length === 1)
	await responsive.ping()
})

test('reattributes altered and cross-form replays to the authenticated participant', async t =>
{
	const connect = await openEndpoint(t)
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const other   = `${form}-other`
	const edit    = transaction(10, 'original')

	await alice.join()
	alice.send({ type: 'push', session: form, transactions: [edit] })

	const { receipts } = await alice.take('ack')
	const { user }     = await alice.take('hello')
	const signed       = { ...edit, proof: receipts[edit.id], user }

	await alice.close()
	await bob.join()
	await bob.join(other)

	bob.send({ type: 'push', session: form, transactions: [{ ...signed, data: 'tampered' }] })
	bob.send({ type: 'push', session: other, transactions: [signed] })

	const tampered = await bob.take('ack')
	const moved    = await bob.take('ack')

	for (const { session, receipts } of [tampered, moved]) {
		const { transactions: [stored] } = await bob.join(session)
		assert.equal(stored.user.id, 'bob')
		assert.equal(stored.proof, receipts[signed.id])
		assert.notEqual(stored.proof, signed.proof)
	}
})

test('retains a detached write for a reconnecting participant and then evicts it', async t =>
{
	t.mock.timers.enable({ apis: ['setTimeout'] })

	const connect = await openEndpoint(t)
	const alice   = await connect('Alice')
	const bob     = await connect('Bob')
	const pending = transaction(10, 'edit awaiting delivery')

	await alice.join()
	alice.send({ type: 'push', session: form, transactions: [pending], detached: true })

	const { receipts } = await alice.take('ack')
	const { user }     = await alice.take('hello')

	alice.send({ type: 'leave', session: form })
	await alice.ping()
	t.mock.timers.tick(9000)

	const history = await bob.join()

	assert.deepEqual(history.transactions, [{ ...pending, proof: receipts[pending.id], user }])

	bob.send({ type: 'leave', session: form })
	await bob.ping()
	t.mock.timers.tick(1000)

	assert.deepEqual((await bob.join()).transactions, [])
})

test('personal journals use the authenticated user and still require access to the original form', async t => {
	const open    = await openEndpoint(t, { authorizeSession: ({ session }) => session === form })
	const alex    = await open('Alex')
	const device  = await open('Alex')
	const sam     = await open('Sam')
	const session = '@personal:' + form
	const write   = transaction(1, 'Private draft')

	await alex.join(session)
	alex.send({ type: 'push', session, transactions: [write] })
	await alex.take('ack')
	assert.deepEqual((await device.join(session)).transactions.map(row => row.data), ['Private draft'])
	assert.deepEqual((await sam.join(session)).transactions, [])
	assert.deepEqual((await sam.join()).transactions, [])
	for (const room of ['@personal:forbidden', '@personal:"alex":' + form]) {
		sam.send({ type: 'join', session: room, known: [] })
		assert.equal((await sam.take('denied')).session, room)
	}
})
