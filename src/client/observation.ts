
export class Observation
{

	private depth = 0
	private observer: MutationObserver

	constructor(target: HTMLFormElement, private changed: (records: MutationRecord[]) => void)
	{
		this.observer = new MutationObserver(records => this.changed(records))
		this.observer.observe(target, { attributes: true, characterData: true, childList: true, subtree: true })
	}

	drain(): void
	{
		const records = this.observer.takeRecords()
		if (records.length) {
			this.changed(records)
		}
	}

	mute(change: () => void): void
	{
		if (!this.depth) {
			this.drain()
		}
		this.depth ++
		try {
			change()
		}
		finally {
			this.depth --
			if (!this.depth) {
				this.observer.takeRecords()
			}
		}
	}

	muted(): boolean
	{
		return !!this.depth
	}

	stop(): void
	{
		this.observer.disconnect()
	}

}


export function changesFieldStructure(records: readonly MutationRecord[]): boolean
{
	return records.some(record => {
		if (record.type === 'attributes') {
			return !['checked', 'selected', 'style', 'value'].includes(record.attributeName ?? '')
		}
		return (record.type === 'childList') && (record.target instanceof Element)
			&& !record.target.closest('[contenteditable]:not([contenteditable="false"])')
	})
}
