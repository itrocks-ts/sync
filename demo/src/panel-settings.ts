
export function bindPanel(
	details: HTMLDetailsElement, query: URLSearchParams, key: string, onChange: () => void
)
{
	const defaultOpen = details.open
	const changed     = defaultOpen ? '0' : '1'
	if (query.get(key) === changed) {
		details.open = !defaultOpen
	}
	else {
		query.delete(key)
	}
	details.addEventListener('toggle', () => {
		const value = (details.open === defaultOpen) ? null : changed
		if (query.get(key) === value) return

		setPanelQuery(query, key, value)
		onChange()
	})
}

export function setPanelQuery(query: URLSearchParams, key: string, value: string | null)
{
	if (value === null) {
		query.delete(key)
	}
	else {
		query.set(key, value)
	}
}
