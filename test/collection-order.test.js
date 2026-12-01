import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeOrder, orderChanged, rowSequence } from '../dist/client/collections/order.js'

function add(row, after, timestamp, id = row)
{
	return { after, row, transaction: { client: 'test', id, timestamp } }
}

function permutations(items)
{
	if (!items.length) return [[]]
	return items.flatMap((item, index) => permutations(items.filter((_, other) => other !== index))
		.map(rest => [item, ...rest]))
}

test('Arrival order does not change placements around the winning order and tombstones', () => {
	const initial    = ['a', 'b', 'c']
	const insertions = [add('x', 'a', 1), add('y', 'x', 2), add('z', 'a', 3)]
	const removed    = new Set(['a', 'x'])

	for (const order of permutations(insertions)) {
		assert.deepEqual(rowSequence(initial, order, removed, ['c', 'a', 'b']), ['c', 'z', 'y', 'b'])
	}
})

test('Concurrent children use UUID tie breaks and retain their own children', () => {
	const insertions = [add('x', 'a', 1), add('y', 'a', 1), add('z', 'x', 2)]
	assert.deepEqual(rowSequence(['a', 'b'], insertions, new Set()), ['a', 'y', 'x', 'z', 'b'])
})

test('Late anchors retain known child placements until their parent is available', () => {
	const insertions = [add('x', 'missing', 1), add('y', 'x', 2)]
	assert.deepEqual(rowSequence(['a'], insertions, new Set()), ['a', 'x', 'y'])
	assert.deepEqual(rowSequence(['a'], [...insertions, add('missing', null, 3)], new Set()), ['missing', 'x', 'y', 'a'])
})

test('Only the first creation can place an identity and reconciliation reuses a baseline entry', () => {
	const insertions = [add('y', 'a', 3), add('y', 'b', 1)]
	assert.deepEqual(rowSequence(['a', 'b', 'y', 'c'], insertions, new Set()), ['a', 'b', 'y', 'c'])
	assert.deepEqual(rowSequence(['a', 'b', 'y', 'c'], insertions, new Set(), ['b', 'a']), ['b', 'y', 'c', 'a'])
})

test('Order detection filters structural edits and projection retains unmentioned items', () => {
	assert.equal(orderChanged(['a', 'b', 'c'], ['b', 'x', 'c']), false)
	assert.equal(orderChanged(['a', 'b', 'c'], ['c', 'x', 'b']), true)
	assert.deepEqual(mergeOrder(['a', 'b', 'c', 'd'], ['d', 'a', 'missing', 'd', 'b']), ['d', 'a', 'c', 'b'])
})
