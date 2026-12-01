import { DEFAULT_PATH } from '../../dist/shared/protocol.js'
import { presenceSelector } from './plugin-options.js'

export function clientCode(plugins: readonly string[], typescript: boolean): string
{
	const selected = [...plugins].sort((first, second) => first.localeCompare(second))
	const imports  = [...selected, 'sync'].sort((first, second) => first.localeCompare(second))
	const calls    = selected.map(name => {
		if (name === 'presence') {
			return `presence({ selector: '${presenceSelector}' })`
		}
		return name + '()'
	})
	const host     = 'ws://127.0.0.1:3001' + DEFAULT_PATH
	return [
		...(typescript
			? [
				'// npm install --save-dev typescript',
				'// npx tsc client.ts --module esnext --moduleResolution bundler --target es2022 --skipLibCheck',
				''
			]
			: []),
		...(imports.length > 4
			? ['import {', '  ' + imports.join(', '), "} from '@itrocks/sync/client'"]
			: ['import { ' + imports.join(', ') + " } from '@itrocks/sync/client'"]),
		...(typescript ? ["import type { SyncOptions } from '@itrocks/sync/client'"] : []),
		'',
		'const options' + (typescript ? ': SyncOptions' : '') + ' = {',
		`  endpoint : '${host}',`,
		"  session  : () => 'sync-example:supplies',",
		...(calls.length > 4
			? ['  plugins  : [', ...calls.map(call => '    ' + call + ','), '  ]']
			: ['  plugins  : [' + calls.join(', ') + ']']),
		'}',
		'',
		'sync(options)'
	].join('\n')
}
