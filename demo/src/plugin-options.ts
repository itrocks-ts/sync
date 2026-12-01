
export const pluginOptions = [
	{ id: 'fields', name: 'fields', description: 'Share edited values and colour fields changed by other people.' },
	{ id: 'focus', name: 'focus', description: 'Show which fields other people are in.' },
	{ id: 'cursor', name: 'cursor', description: 'Show the character position of other people in text fields.' },
	{ id: 'range', name: 'range', description: 'Show the text ranges other people have selected.' },
	{ id: 'rows', name: 'rows', description: 'Share additions and removals from the order.' },
	{ id: 'row-order', name: 'rowOrder', description: 'Share changes to the order of rows.' },
	{ id: 'column-order', name: 'columnOrder', description: 'Share changes to the order of columns.' },
	{ id: 'naming', name: 'naming', description: 'Assign unique HTML names to new rows.' },
	{ id: 'reconciliation', name: 'reconciliation', description: 'Match added rows to their saved copies.' }
] as const

export function readPlugins(query: string | null)
{
	const selected = query?.split(',')
	return pluginOptions.filter(({ id }) => !selected || selected.includes(id))
}

export function setPluginQuery(url: URL, query: string | null)
{
	if (query === null) {
		url.searchParams.delete('plugins')
	}
	else {
		url.searchParams.set('plugins', query)
	}
}
