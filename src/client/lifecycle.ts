import type { CursorPosition } from '../shared/protocol.js'
import type { Participant } from '../shared/protocol.js'
import type { RangeSelection } from '../shared/protocol.js'
import type { Transaction } from '../shared/protocol.js'
import type { User }        from '../shared/protocol.js'
import { autoCollections }  from './collections.js'
import type { CollectionOptions } from './collections.js'
import { Collections }     from './collections.js'
import { FieldAddresses }  from './field-address.js'
import type { InputPairOptions } from './field-address.js'
import type { Journal }     from './journal.js'
import { changesFieldStructure } from './observation.js'
import { Observation }     from './observation.js'
import type { Lifecycle }  from './plugin.js'
import type { Plugin }     from './plugin.js'

export class FormLifecycle
{

	private destroyed   = false
	private observation : Observation
	private plugins     : Lifecycle[] = []
	private replay      = false
	private scheduled   = false

	constructor(
		form: HTMLFormElement,
		client: string,
		options: readonly CollectionOptions[],
		plugins: readonly Plugin[],
		journal: Journal,
		publish: (type: string, data: unknown, key?: string) => Transaction,
		focus: (field: string | null) => void,
		cursor: (position: CursorPosition | null) => void,
		range: (selection: RangeSelection | null) => void,
		user: () => User | undefined,
		ignore?: string,
		inputPairs?: string | InputPairOptions,
		personal = false
	) {
		const collections = new Collections(form, options, client)
		const configured  = options.some(option => !autoCollections.includes(option))
		const addresses   = new FieldAddresses(form, collections, ignore, inputPairs, personal)
		const display     = { caret: true }

		this.observation = new Observation(form, records => {
			const structure = changesFieldStructure(records)
			if (structure || configured) {
				collections.refresh()
			}
			if (structure) {
				addresses.invalidate()
			}
			for (const plugin of this.plugins) {
				plugin.observe?.(records)
			}
			this.flush('local')
		})
		try {
			for (const plugin of plugins) {
				this.plugins.push(plugin.init({
					addresses, client, collections, cursor, display, focus, form, publish, range, user,
					changed      : () => this.changed(),
					fieldChanged : (control, change) => {
						for (const plugin of this.plugins) {
							plugin.fieldChanged?.(control, change)
						}
					},
					history      : () => journal.transactions(),
					mute         : change => this.observation.mute(change),
					muted        : () => this.observation.muted(),
					replaying    : () => this.replay,
					snapshot     : row => addresses.snapshot(row)
				}))
			}
		}
		catch (error) {
			this.destroy()
			throw error
		}
	}

	changed(): void
	{
		if (this.scheduled || this.destroyed) return
		this.scheduled = true
		queueMicrotask(() => {
			this.scheduled = false
			if (this.destroyed) return
			this.flush('local')
		})
	}

	drain(): void
	{
		this.observation.drain()
	}

	destroy(): void
	{
		this.observation.drain()
		this.observation.stop()
		this.destroyed = true
		for (const plugin of this.plugins.slice().reverse()) {
			plugin.destroy?.()
		}
		this.plugins = []
	}

	prepare(transaction: Transaction): void
	{
		for (const plugin of this.plugins) {
			plugin.prepare?.(transaction)
		}
	}

	presence(participants: readonly Participant[], self?: string): void
	{
		for (const plugin of this.plugins) {
			plugin.presence?.(participants, self)
		}
	}

	cursor(client: string, position: CursorPosition | null): void
	{
		for (const plugin of this.plugins) {
			plugin.cursor?.(client, position)
		}
	}

	range(client: string, selection: RangeSelection | null): void
	{
		for (const plugin of this.plugins) {
			plugin.range?.(client, selection)
		}
	}

	receive(transactions: readonly Transaction[], replay = false): void
	{
		this.observation.mute(() => {
			this.replay = replay
			try {
				for (const transaction of transactions) {
					for (const plugin of this.plugins) {
						plugin.receive?.(transaction)
					}
				}
				this.flush('remote')
			}
			finally {
				this.replay = false
			}
		})
	}

	private flush(source: 'local' | 'remote'): void
	{
		for (const plugin of this.plugins) {
			plugin.flush?.(source)
		}
	}

}
