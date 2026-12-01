import { Receipts }     from './receipts.js'
import type { JournalObserver } from './server.js'
import { SyncEngine }   from './server.js'
import type { SyncOptions } from './server.js'
import type { SyncServer }  from './server.js'
import { Sessions }    from './sessions.js'
import { Transactions } from './transactions.js'

export function createSyncServer<Request>(options: SyncOptions<Request>): SyncServer<Request>
{
	const observer = options.onJournal
	const notify: JournalObserver | undefined = observer && ((session, stored) => {
		try {
			observer(session, stored)
		}
		catch {
			// Observing the journal must not interrupt delivery.
		}
	})
	return new SyncEngine(options, new Sessions(notify), new Transactions(new Receipts(options.replaySecret), notify))
}
