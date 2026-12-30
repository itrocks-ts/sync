import assert from 'node:assert/strict'
import test from 'node:test'
import { Clock } from '../dist/client/clock.js'
import { Journal } from '../dist/client/journal.js'
import { Outbox } from '../dist/client/outbox.js'

const tx = (id, timestamp = 1) => ({ client: 'client', data: id, id, timestamp, type: 'field' })

test('clock calibration uses the most precise round trip and stamps local changes monotonically', () => {
	const clock = new Clock()
	const before = clock.now()
	clock.measure(1000, 1400, 1200)
	clock.measure(1000, 1252, 1004)
	clock.measure(1000, 1375, 1050)
	assert.equal(clock.seal(), 250)
	assert.equal(clock.seal(), 0)
	const first = clock.now()
	assert.ok((first - before) >= 250)
	assert.ok(clock.now() > first)
})

test('journal keeps chronological order and confirms a duplicate without losing its data', () => {
	const journal = new Journal()
	assert.equal(journal.add(tx('z', 8), true), true)
	assert.equal(journal.add(tx('a', 8)), true)
	assert.equal(journal.add(tx('b', 3)), true)
	assert.equal(journal.add(tx('a', 0), true), false)
	assert.deepEqual(journal.transactions().map(value => value.id), ['b', 'a', 'z'])
	assert.deepEqual(journal.ids(), ['z', 'a'])
	journal.confirm({ id: 'a', proof: 'test', user: { id: 'a', name: 'Alex' } })
	assert.equal(journal.get('a').timestamp, 8)
	assert.equal(journal.get('a').proof, 'test')
	journal.correct(50)
	assert.equal(journal.transactions()[0].timestamp, 53)
})

test('a conflicting acknowledgement retains the canonical content and its proof', () => {
	const journal   = new Journal()
	const canonical = { ...tx('same'), data: 'stored', proof: 'test', user: { id: 'a', name: 'Alex' } }
	journal.add(tx('same'))
	journal.confirmCanonical(canonical)

	assert.deepEqual(journal.ids(), ['same'])
	assert.deepEqual(journal.transactions(), [canonical])
})

test('journal compacts confirmed values without losing the last shared value during an offline edit', () => {
	const journal = new Journal()
	const outbox  = new Outbox(100, assert.fail)
	const field   = (id, timestamp, row = 'row:one') => ({
		...tx(id, timestamp), data: { address: { collection: 'table', row, field: 'name' }, value: id }
	})
	const first   = field('first', 10)
	const winner  = field('winner', 20)
	const pending = field('pending', 30)
	const editing = field('editing', 40)
	const other   = field('other', 20, 'row:two')
	const added   = { ...tx('added', 5), type: 'add-row' }

	journal.add(added, true)
	journal.add(first, true)
	journal.add(other, true)
	journal.add(pending)
	outbox.plan(pending, 0, 'name')
	journal.add(editing)
	assert.equal(outbox.plan(editing, 1, 'name'), pending)
	journal.discardPending(pending)
	assert.equal(journal.add(winner, true), true)
	assert.equal(journal.add(field('late', 20), true), false)
	assert.equal(journal.get(first.id), undefined)
	assert.equal(journal.get(pending.id), undefined)
	assert.deepEqual(new Set(journal.ids()), new Set([added.id, other.id, winner.id]))
	assert.deepEqual(journal.transactions(), [added, other, winner, editing])

	journal.confirm({ ...editing, proof: 'receipt', user: { id: 'alice', name: 'Alice' } })
	assert.equal(journal.get(editing.id), editing)
	assert.equal(editing.proof, 'receipt')
	assert.equal(editing.user.name, 'Alice')
	assert.equal(journal.get(winner.id), undefined)
	assert.deepEqual(journal.transactions(), [added, other, editing])
})

test('outbox sends the newest value per field and prepares it only once across retries', () => {
	const prepared = []
	const probes   = []
	const queue    = new Outbox(100, ids => probes.push(ids))
	const sent     = []

	const prepare = value => prepared.push(value.id)
	const send    = values => {
		sent.push(values.map(value => value.id))
		return true
	}

	queue.plan(tx('a'), 0, 'one')
	queue.plan(tx('b'), 40, 'one')
	queue.plan(tx('c'), 0, 'two')
	assert.equal(queue.pump(99, send, prepare), 100)
	assert.equal(queue.pump(100, send, prepare), 140)
	assert.equal(queue.pump(140, send, prepare), 3100)
	queue.plan(tx('d'), 150, 'one')
	assert.equal(queue.pump(250, send, prepare), 3100)
	assert.deepEqual(sent, [['c'], ['b']])
	assert.equal(queue.pump(3100, send, prepare), 3140)
	assert.deepEqual(probes, [['c']])
	assert.deepEqual(sent, [['c'], ['b']])
	queue.resume(3120, probes[0])
	queue.pump(3120, send, prepare)
	assert.deepEqual(sent.at(-1), ['c'])
	queue.acknowledge(['b', 'c', 'unrecognised'])
	queue.pump(3200, send, prepare)
	assert.deepEqual(sent.at(-1), ['d'])
	assert.deepEqual(prepared, ['c', 'b', 'd'])
	queue.acknowledge(['d'])
	assert.equal(queue.empty, true)
})

test('outbox retains a pending offline transfer and retries with the same UUID after resume', () => {
	const queue = new Outbox(100, assert.fail)
	const transaction = tx('offline')
	const sent = []
	queue.plan(transaction, 0)
	queue.pump(100, () => false)
	queue.resume(200)
	queue.pump(200, values => { sent.push(...values); return true })
	assert.deepEqual(sent, [transaction])
	assert.deepEqual(queue.ids(), ['offline'])
	queue.acknowledge(['offline'])
	assert.equal(queue.empty, true)
})
