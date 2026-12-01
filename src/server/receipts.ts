import { createHmac }       from 'node:crypto'
import { randomBytes }      from 'node:crypto'
import { timingSafeEqual }  from 'node:crypto'

import type { Transaction } from '../shared/protocol.js'
import type { User }        from '../shared/protocol.js'

export type ReplaySecret = string | Uint8Array

const processSecret = randomBytes(32)

export class Receipts
{

	constructor(private readonly secret: ReplaySecret = processSecret) {}

	accept(session: string, transaction: Transaction, user: User)
	{
		if (this.verify(session, transaction)) {
			return { recovered: true, transaction }
		}

		const accepted = { ...transaction, user }

		return { recovered: false, transaction: { ...accepted, proof: this.sign(session, accepted) } }
	}

	private sign(session: string, transaction: Transaction): string
	{
		const { client, data, id, timestamp, type, user } = transaction
		const content = JSON.stringify([session, id, client, timestamp, type, data, user?.id, user?.name])

		return createHmac('sha256', this.secret).update(content).digest('hex')
	}

	private verify(session: string, transaction: Transaction): boolean
	{
		const { proof, user } = transaction

		if (!user || !proof || !/^[a-f0-9]{64}$/.test(proof)) return false

		return timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(this.sign(session, transaction), 'hex'))
	}

}
