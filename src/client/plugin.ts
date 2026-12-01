import type { CursorPosition } from '../shared/protocol.js'
import type { Participant } from '../shared/protocol.js'
import type { RangeSelection } from '../shared/protocol.js'
import type { Transaction } from '../shared/protocol.js'
import type { User }        from '../shared/protocol.js'
import type { Collections } from './collections.js'
import type { FieldAddresses } from './field-address.js'
import type { FieldValue }  from './field-value.js'

export interface Lifecycle
{
	cursor?(client: string, position: CursorPosition | null): void
	destroy?(): void
	flush?(source: 'local' | 'remote'): void
	observe?(records: MutationRecord[]): void
	prepare?(transaction: Transaction): void
	presence?(participants: readonly Participant[], self: string | undefined): void
	range?(client: string, selection: RangeSelection | null): void
	receive?(transaction: Transaction): void
}

export interface Plugin
{
	name: string
	init(context: PluginContext): Lifecycle
}

export interface PluginContext
{
	addresses   : FieldAddresses
	client      : string
	collections : Collections
	display?    : { caret: boolean }
	form        : HTMLFormElement
	changed(): void
	cursor(position: CursorPosition | null): void
	focus(field: string | null): void
	history(): readonly Transaction[]
	mute(change: () => void): void
	muted(): boolean
	publish(type: string, data: unknown, key?: string): Transaction
	range(selection: RangeSelection | null): void
	replaying(): boolean
	snapshot(row: Element): Record<string, FieldValue>
	user(): User | undefined
}
