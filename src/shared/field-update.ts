
export type FieldValue = string | boolean | number | string[] | null

export interface FieldAddress
{
	field       : string
	collection? : string
	row?        : string
}

export interface FieldUpdate
{
	address : FieldAddress
	value   : FieldValue
}

export function addressKey(address: FieldAddress): string
{
	return JSON.stringify([address.collection ?? '', address.row ?? '', address.field])
}

export function fieldUpdate(data: unknown): FieldUpdate | undefined
{
	if ((typeof data !== 'object') || !data) return
	const update = data as FieldUpdate
	const value  = update.value
	if (!readFieldAddress(update.address)) return
	if (
		(value === null) || (typeof value === 'string') || (typeof value === 'boolean') || Number.isFinite(value)
		|| (Array.isArray(value) && value.every(item => typeof item === 'string'))
	) return update
}

export function parseAddress(key: string): FieldAddress | undefined
{
	try {
		const parts: unknown = JSON.parse(key)
		if (!Array.isArray(parts) || (parts.length !== 3) || parts.some(part => typeof part !== 'string')) {
			return
		}
		const [collection, row, field] = parts
		return collection ? { collection, row, field } : { field }
	}
	catch {
		return
	}
}

export function readFieldAddress(value: unknown): FieldAddress | undefined
{
	const address = value as FieldAddress | undefined
	if (!address || (typeof address.field !== 'string')) return
	if (
		((address.collection !== undefined) || (address.row !== undefined))
		&& ((typeof address.collection !== 'string') || (typeof address.row !== 'string'))
	) return
	return address
}
