import { Journal }           from './journal.js'
import type { Participants } from './participants.js'
import type { JournalObserver } from './server.js'

export interface Session
{
	deferEviction?: boolean
	eviction?:      ReturnType<typeof setTimeout>
	id:             string
	journal:        Journal
	participants:   Participants
}

const detachedJournalGrace = 10_000

export class Sessions
{

	private readonly sessions = new Map<string, Session>()

	constructor(private readonly onJournal?: JournalObserver) {}

	clear()
	{
		for (const session of this.sessions.values()) {
			clearTimeout(session.eviction)
			this.onJournal?.(session.id, 0)
		}
		this.sessions.clear()
	}

	get(id: string)
	{
		return this.sessions.get(id)
	}

	open(id: string)
	{
		const open = this.sessions.get(id)

		if (open) return open

		const session: Session = { id, journal: new Journal(), participants: new Map() }

		this.sessions.set(id, session)
		return session
	}

	removeIfEmpty(session: Session)
	{
		if (session.participants.size) return

		if (session.deferEviction) {
			session.deferEviction = false
			clearTimeout(session.eviction)
			session.eviction = setTimeout(() => {
				session.eviction = undefined
				this.removeIfEmpty(session)
			}, detachedJournalGrace).unref()
		}
		else if (!session.eviction) {
			this.sessions.delete(session.id)
			this.onJournal?.(session.id, 0)
		}
	}

}
