
export type PluginId = PluginOption['id']
type PluginOption = typeof pluginSections[number]['plugins'][number]

export const presenceSelector = '#participants'

export const pluginSections = [
	{
		title: 'Presence',
		plugins: [
			{ id: 'cursor', name: 'cursor', description: 'Show the character position of other people in text fields.' },
			{ id: 'focus', name: 'focus', description: 'Show which fields other people are in.' },
			{ id: 'presence', name: 'presence', description: 'Show who else is in the same form.' },
			{ id: 'range', name: 'range', description: 'Show the text ranges other people have selected.' }
		]
	},
	{
		title: 'Field editing',
		plugins: [
			{ id: 'fields', name: 'fields', description: 'Share edited values.' },
			{ id: 'hilight', name: 'hilight', description: 'Colour edits by other people when fields is enabled.' }
		]
	},
	{
		title: 'Collections',
		plugins: [
			{ id: 'column-order', name: 'columnOrder', description: 'Share changes to the order of columns.' },
			{ id: 'naming', name: 'naming', description: 'Assign unique HTML names to new rows.' },
			{ id: 'reconciliation', name: 'reconciliation', description: 'Match added rows to their saved copies.' },
			{ id: 'row-order', name: 'rowOrder', description: 'Share changes to the order of rows.' },
			{ id: 'rows', name: 'rows', description: 'Share additions and removals from the order.' }
		]
	}
] as const

const pluginOptions = pluginSections.flatMap<PluginOption>(({ plugins }) => plugins)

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
