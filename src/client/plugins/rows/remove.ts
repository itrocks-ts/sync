
export function removeRows(
	existing: Map<string, Element>, removed: ReadonlySet<string>, preserve: (row: Element) => void
): boolean
{
	let changed = false
	for (const id of removed) {
		const row = existing.get(id)
		if (!row) continue

		preserve(row)
		row.remove()
		existing.delete(id)
		changed = true
	}
	return changed
}
