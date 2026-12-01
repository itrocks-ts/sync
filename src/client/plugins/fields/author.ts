import { compareTransactions }      from '../../../shared/protocol.js'
import type { Transaction }         from '../../../shared/protocol.js'
import type { User }                from '../../../shared/protocol.js'
import { paintAuthorBackground }    from '../../author-background.js'
import { restoreAuthorBackground }  from '../../author-background.js'
import type { Control }             from '../../field-value.js'
import { userColour }              from '../../user-colour.js'

interface Edit
{
	transaction: Transaction
	user?: User
}

export class Authors
{

	private dirty   = new Set<HTMLElement>()
	private edits   = new Map<HTMLElement, Map<Control, Edit>>()
	private targets = new Map<Control, HTMLElement>()

	clear(control: Control): void
	{
		const target = this.targets.get(control)
		if (!target) return

		this.targets.delete(control)
		const edits = this.edits.get(target)!
		edits.delete(control)
		if (!edits.size) {
			this.edits.delete(target)
		}
		this.dirty.add(target)
	}

	prune(keep: (control: Control) => boolean): void
	{
		for (const control of this.targets.keys()) {
			if (keep(control)) continue
			this.clear(control)
		}
	}

	render(): void
	{
		for (const target of this.dirty) {
			let latest: Edit | undefined
			for (const edit of this.edits.get(target)?.values() ?? []) {
				if (!latest || (compareTransactions(edit.transaction, latest.transaction) > 0)) {
					latest = edit
				}
			}
			if (latest?.user) {
				paintAuthorBackground(target, userColour(latest.user))
			}
			else {
				restoreAuthorBackground(target, target)
			}
		}
		this.dirty.clear()
	}

	set(control: Control, target: HTMLElement, transaction: Transaction, user?: User): void
	{
		if (this.targets.get(control) !== target) {
			this.clear(control)
			this.targets.set(control, target)
		}
		const edits = this.edits.get(target) ?? new Map<Control, Edit>()
		edits.set(control, { transaction, user })
		this.edits.set(target, edits)
		this.dirty.add(target)
	}

}
