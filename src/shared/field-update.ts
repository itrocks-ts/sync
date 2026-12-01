
export type FieldValue = string | boolean | string[] | null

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
	const update  = data as FieldUpdate
	const address = update.address
	const value   = update.value
	if (!address || (typeof address.field !== 'string')) return
	if (
		((address.collection !== undefined) || (address.row !== undefined))
		&& ((typeof address.collection !== 'string') || (typeof address.row !== 'string'))
	) return
	if (
		(value === null) || (typeof value === 'string') || (typeof value === 'boolean')
		|| (Array.isArray(value) && value.every(item => typeof item === 'string'))
	) return update
}
