#!/usr/bin/env node
import { once }      from 'node:events'
import { parseArgs } from 'node:util'

import { DEFAULT_PATH }           from '../shared/protocol.js'
import { createStandaloneServer } from './standalone.js'

async function main()
{
	const { values } = parseArgs({ options: {
		help: { type: 'boolean', short: 'h' },
		host: { type: 'string', default: '127.0.0.1' },
		path: { type: 'string', default: DEFAULT_PATH },
		port: { type: 'string', short: 'p', default: '3001' }
	} })

	if (values.help) {
		console.log('Usage: sync-server [--host HOST] [--port PORT] [--path PATH]\n'
			+ `\nDefaults to 127.0.0.1:3001${DEFAULT_PATH}.`)
		return
	}
	const port = Number(values.port)
	if (!/^\d+$/.test(values.port) || (port > 65_535)) {
		throw new RangeError('--port must be an integer between 0 and 65535')
	}
	if (!values.host.trim()) {
		throw new TypeError('--host must be a non-empty hostname or address')
	}
	if (!/^\/(?!\/)[^?#\\\s]*$/.test(values.path)) {
		throw new TypeError('--path must be an absolute URL path')
	}

	const { server } = createStandaloneServer({ path: values.path })
	const listening  = once(server, 'listening')
	server.listen(port, values.host)
	await listening

	const address = server.address()
	if (address && (typeof address !== 'string')) {
		const host = (address.family === 'IPv6') ? ('[' + address.address + ']') : address.address
		console.log(`Sync server listening at ws://${host}:${address.port}${values.path}`)
	}
}

try {
	await main()
}
catch (error) {
	console.error(error instanceof Error ? error.message : error)
	process.exitCode = 1
}
