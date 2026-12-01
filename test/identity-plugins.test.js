import assert   from 'node:assert/strict'
import { test } from 'node:test'

import { findNamingIndex }  from '../dist/client/plugins/naming/algorithm.js'
import { reconciliation }   from '../dist/client/plugins/reconciliation/index.js'
import { matchRows }        from '../dist/client/plugins/reconciliation/matching.js'

const collection = 'people'

function reconciliationFixture(initial, algorithm)
{
	const aliases   = new Map()
	const rows      = new Map(Object.entries(initial).map(([id, values]) => [id, { values }]))
	const reads     = { items: 0, snapshots: 0 }
	const state     = {
		id: collection,
		initial: Object.keys(initial),
		affected: () => true,
		items() {
			reads.items ++
			return [...rows.values()]
		}
	}
	const canonical = (_collection, id) => aliases.get(id) ?? id
	const findRow   = (name, id) => rows.get(canonical(name, id))
	const bindings  = []
	const sent      = []
	let   replaying = true
	const lifecycle = reconciliation(algorithm).init({
		changed: () => {},
		collections: {
			canonical,
			findRow,
			get: name => (name === collection) ? state : undefined,
			rawIdentity: (_collection, element) => [...rows].find(([, row]) => row === element)[0],
			rebind(name, next, historical) {
				assert.equal(name, collection)
				const removed = []
				for (const [raw, target] of next) {
					if (rows.has(raw) && rows.has(target)) {
						assert.equal(historical.has(raw), true)
						removed.push(rows.get(raw))
						rows.delete(raw)
					}
				}
				aliases.clear()
				for (const [raw, target] of next) {
					aliases.set(raw, target)
				}
				bindings.push({ aliases: Object.fromEntries(aliases), removed })
				return true
			}
		},
		mute: change => change(),
		publish(type, data) {
			sent.push({ type, data })
			return transaction(type, data, 1000 + sent.length, 'local-' + sent.length)
		},
		replaying: () => replaying,
		snapshot(row) {
			reads.snapshots ++
			return row.values
		}
	})

	return {
		bindings,
		canonical: id => canonical(collection, id),
		lifecycle,
		reads,
		rows,
		sent,
		setLive: () => { replaying = false }
	}
}

function row(id, values)
{
	return { id, values }
}

function transaction(type, data, timestamp = 1, id = String(timestamp))
{
	return { client: 'remote', data, id, timestamp, type }
}

test('a replayed row that later matches preserves the original DOM element', () =>
{
	const fixture = reconciliationFixture({ 'key:alison': { name: 'Alison' } })
	const { lifecycle, rows, sent } = fixture
	const initial = rows.get('key:alison')
	const clone   = { values: { name: 'Formerly different' } }

	lifecycle.receive(transaction('add-row', { collection, row: 'uuid-one', values: clone.values }))
	lifecycle.flush('remote')
	assert.deepEqual(sent, [])

	rows.set('uuid-one', clone)
	fixture.setLive()
	lifecycle.receive(transaction('field', {
		address: { collection, field: 'name', row: 'uuid-one' },
		value: 'Alison'
	}, 2))
	lifecycle.flush('remote')
	assert.deepEqual(fixture.bindings, [{ aliases: { 'uuid-one': 'key:alison' }, removed: [clone] }])
	assert.equal(rows.get('key:alison'), initial)
	assert.equal(rows.has('uuid-one'), false)
})

test('associates exact duplicate snapshots one at a time by stable identity', () =>
{
	const first  = { checked: true, selection: ['B', 'C'] }
	const second = { selection: ['B', 'C'], checked: true }
	const local  = [row('c', {}), row('b', first), row('a', first)]
	const remote = [row('z', {}), row('y', second), row('x', second), row('w', { checked: true })]

	assert.deepEqual(matchRows(local, remote), [{ first: 'a', second: 'x' }, { first: 'b', second: 'y' }])
	assert.deepEqual(matchRows(local.reverse(), remote.reverse()), [
		{ first: 'a', second: 'x' },
		{ first: 'b', second: 'y' }
	])
})

test('conflicting duplicate associations converge across separately flushed deliveries', () =>
{
	const proposals = [
		{ collection, first: 'key:a', second: 'uuid-x' },
		{ collection, first: 'key:b', second: 'uuid-y' },
		{ collection, first: 'key:a', second: 'uuid-y' },
		{ collection, first: 'key:b', second: 'uuid-x' }
	].map((data, index) => transaction('associate-rows', data, 1, String(index)))

	for (const order of [[0, 1, 2, 3], [2, 3, 0, 1], [0, 2, 3, 1]]) {
		const { canonical, lifecycle } = reconciliationFixture({})
		for (const index of order) {
			lifecycle.receive(proposals[index])
			lifecycle.flush('remote')
		}

		assert.deepEqual(['uuid-x', 'uuid-y'].map(canonical), ['key:a', 'key:b'])
	}
})

test('keeps an ordinary live insertion distinct from an equal persisted row', () =>
{
	const fixture = reconciliationFixture({ 'key:1': { name: 'Alison' } })
	const { lifecycle, reads, sent } = fixture
	fixture.setLive()
	for (let index = 0; index < 50; index ++) {
		lifecycle.receive(transaction('add-row', { collection, row: 'uuid-' + index, values: { name: 'Alison' } }, index))
	}
	lifecycle.flush('remote')
	lifecycle.flush('local')

	assert.deepEqual(sent, [])
	assert.deepEqual(reads, { items: 0, snapshots: 0 })
})

test('keeps a persisted identity from consuming two aliases before materialization', () =>
{
	const { bindings, lifecycle } = reconciliationFixture({})
	lifecycle.receive(transaction('associate-rows', { collection, first: 'key:1', second: 'first-uuid' }))
	lifecycle.receive(transaction('associate-rows', { collection, first: 'key:1', second: 'second-uuid' }, 2))
	lifecycle.flush('remote')

	assert.deepEqual(bindings, [{ aliases: { 'first-uuid': 'key:1' }, removed: [] }])
})

test('retains a locally inferred proposal through a temporary conflicting association', () =>
{
	const { canonical, lifecycle, sent } = reconciliationFixture({
		'key:a': { name: 'Alison' },
		'key:b': { name: 'Bonnie' }
	})
	lifecycle.receive(transaction('add-row', { collection, row: 'uuid-x', values: { name: 'Alison' } }, 10))
	lifecycle.flush('remote')
	assert.equal(canonical('uuid-x'), 'key:a')

	lifecycle.receive(transaction('associate-rows', { collection, first: 'key:a', second: 'uuid-y' }, 20))
	lifecycle.flush('remote')
	assert.equal(canonical('uuid-x'), 'uuid-x')

	lifecycle.receive(transaction('associate-rows', { collection, first: 'key:b', second: 'uuid-y' }, 19))
	lifecycle.flush('remote')
	assert.deepEqual(['uuid-x', 'uuid-y'].map(canonical), ['key:a', 'key:b'])
	assert.equal(sent.length, 1)
})

test('matches a locally updated snapshot and consumes the association once', () =>
{
	const fixture = reconciliationFixture({ 'key:1': { name: 'Initially different' } })
	const { lifecycle, rows, sent } = fixture
	lifecycle.receive(transaction('field', {
		address: { collection, field: 'name', row: 'uuid-one' },
		value: 'New'
	}))
	lifecycle.flush('remote')
	assert.deepEqual(sent, [])

	rows.get('key:1').values.name = 'New'
	lifecycle.flush('local')
	lifecycle.receive(transaction('field', {
		address: { collection, field: 'name', row: 'uuid-two' },
		value: 'New'
	}, 2))
	lifecycle.flush('remote')

	assert.deepEqual(sent, [{ type: 'associate-rows', data: { collection, first: 'key:1', second: 'uuid-one' } }])
})

test('enumerates mounted rows once for an unresolved comparison', () =>
{
	const saved = Object.fromEntries(Array.from({ length: 25 }, (_, index) => ['key:' + index, { name: 'Saved' }]))
	const { lifecycle, reads } = reconciliationFixture(saved)
	lifecycle.receive(transaction('add-row', { collection, row: 'pending', values: { name: 'Different' } }))
	lifecycle.flush('remote')

	assert.deepEqual(reads, { items: 1, snapshots: 25 })
})

test('recognizes bracket numbering and preserves fixed and nested segments', () =>
{
	const row = ['episodes[2025][actors][4][name]', 'episodes[2025][actors][4][roles][8][name]']
	const siblings = [
		['episodes[2025][actors][2][name]', 'episodes[2025][actors][2][roles][8][name]'],
		['episodes[2025][actors][15][name]', 'episodes[2025][actors][15][roles][0][name]']
	]
	assert.deepEqual(findNamingIndex(row, siblings), {
		index: '16',
		prefix: 'episodes[2025][actors][',
		previous: '4'
	})
})

test('recognizes dotted and padded numbering in a cloned single-field row', () =>
{
	assert.deepEqual(findNamingIndex(['actors.007.name'], [['actors.007.name']]), {
		index: '008',
		prefix: 'actors.',
		previous: '007'
	})
})

test('retains the latest field version when snapshots and changes arrive out of order', () =>
{
	const { lifecycle, sent } = reconciliationFixture({ 'key:1': { name: 'Current', title: 'Actor' } })
	const address = { collection, field: 'name', row: 'uuid-one' }
	lifecycle.receive(transaction('field', { address, value: 'Current' }, 5, 'z'))
	lifecycle.receive(transaction('field', { address, value: 'Old' }, 5, 'a'))
	lifecycle.receive(transaction('add-row', {
		collection,
		row: 'uuid-one',
		values: { name: 'Original', title: 'Actor' }
	}, 1))

	lifecycle.flush('remote')
	assert.deepEqual(sent, [{ type: 'associate-rows', data: { collection, first: 'key:1', second: 'uuid-one' } }])
})
