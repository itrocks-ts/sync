import type { FieldValue } from '../../field-value.js'

export type MatchRows = (local: readonly RowSnapshot[], remote: readonly RowSnapshot[]) => RowAssociation[]
export type Values    = Readonly<Record<string, FieldValue>>

export interface RowAssociation
{
	first: string
	second: string
}

export interface RowSnapshot
{
	id: string
	values: Values
}

export function matchRows(local: readonly RowSnapshot[], remote: readonly RowSnapshot[]): RowAssociation[]
{
	const available = new Map<string, string[]>()
	const matches: RowAssociation[] = []

	for (const row of [...local].sort((first, second) => compareRows(second, first))) {
		const key = signature(row.values)
		if (!key) continue
		const rows = available.get(key)
		if (rows) {
			rows.push(row.id)
		}
		else {
			available.set(key, [row.id])
		}
	}
	for (const row of [...remote].sort(compareRows)) {
		const key = signature(row.values)
		if (!key) continue
		const first = available.get(key)?.pop()
		if (first !== undefined) {
			matches.push({ first, second: row.id })
		}
	}

	return matches
}

function compareRows(first: RowSnapshot, second: RowSnapshot): number
{
	if (first.id === second.id) return 0
	return (first.id < second.id) ? -1 : 1
}

function signature(values: Values): string | undefined
{
	const keys = Object.keys(values).sort()
	if (!keys.length) return
	return JSON.stringify(keys.map(key => [key, values[key]]))
}
