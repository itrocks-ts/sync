import { Receipts }     from './receipts.js'
import { SyncEngine }   from './server.js'
import type { SyncOptions } from './server.js'
import type { SyncServer }  from './server.js'
import { Sessions }    from './sessions.js'
import { Transactions } from './transactions.js'

export function createSyncServer<Request>(options: SyncOptions<Request>): SyncServer<Request>
{
	return new SyncEngine(options, new Sessions(), new Transactions(new Receipts(options.replaySecret)))
}
