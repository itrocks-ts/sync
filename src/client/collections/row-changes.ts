import type { Transaction } from '../../shared/protocol.js'
import type { RowCreation }  from '../collections.js'

interface RowReference
{
	collection: string
	row:        string
}

interface RowRemoval extends RowReference
{
	after?: string | null
}

export function creationOf(transaction: Transaction): RowCreation | undefined
{
	if (transaction.type !== 'add-row') return undefined
	const data = rowReference(transaction.data) as RowCreation | undefined
	if (!data || ((data.after !== null) && (typeof data.after !== 'string'))) return undefined
	if (!data.values || (typeof data.values !== 'object') || Array.isArray(data.values)) return undefined
	return data
}

export function removalOf(transaction: Transaction): RowRemoval | undefined
{
	if (transaction.type !== 'remove-row') return undefined
	const data = rowReference(transaction.data) as RowRemoval | undefined
	if (!data || ((data.after != null) && (typeof data.after !== 'string'))) return undefined
	return data
}

function rowReference(data: unknown): RowReference | undefined
{
	if (!data || (typeof data !== 'object')) return undefined
	const row = data as Partial<RowReference>
	return ((typeof row.collection === 'string') && (typeof row.row === 'string'))
		? row as RowReference
		: undefined
}
