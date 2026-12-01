
export type ServerAdapter = 'express' | 'fastify' | 'standalone'

function align(lines: string[], separator: string): string[]
{
	const column = Math.max(...lines.map(line => line.indexOf(separator)))
	return lines.map(line => {
		const offset = line.indexOf(separator)
		if (offset === -1) return line
		return line.slice(0, offset).padEnd(column) + line.slice(offset)
	})
}

function routes(typescript: boolean): string
{
	const argumentsOf = typescript ? 'request: IncomingMessage, response: ServerResponse' : 'request, response'
	return String.raw`const files = new Map([
  ['/',          { file: new URL('./index.html', import.meta.url),               type: 'text/html' }],
  ['/client.js', { file: new URL('./client.js', import.meta.url),                type: 'text/javascript' }],
  ['/demo.css',  { file: new URL(import.meta.resolve('@itrocks/sync/demo.css')), type: 'text/css' }]
])
const modules = new URL('../', import.meta.resolve('@itrocks/sync/client'))

async function serveExample(${argumentsOf}) {
  const path   = (request.url ?? '/').split('?', 1)[0]
  const module = path.match(/^\/sync\/((?:client|shared)\/[\w/-]+\.js)$/)?.[1]
  const asset  = files.get((path === '/index.html') ? '/' : path)
    ?? (module && { file: new URL(module, modules), type: 'text/javascript' })
  if (!asset) {
    response.writeHead(404).end()
    return
  }

  try {
    const content = await readFile(asset.file)
    response.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type':                asset.type + '; charset=utf-8'
    }).end((request.method === 'HEAD') ? undefined : content)
  }
  catch {
    response.writeHead(404).end()
  }
}`
}

export function serverCode(adapter: ServerAdapter, typescript: boolean): string
{
	const filename = typescript ? 'server.mts' : 'server.mjs'
	const packages =
		(adapter === 'express') ? '@itrocks/sync express' :
		(adapter === 'fastify') ? '@itrocks/sync fastify @fastify/websocket' :
		'@itrocks/sync'
	const imports = [
		`// npm install ${packages}`,
		`// node ${filename}`,
		'',
		...((adapter === 'standalone') ? [] : ["import { randomUUID } from 'node:crypto'"]),
		"import { readFile } from 'node:fs/promises'",
		...((adapter === 'fastify') ? [] : ["import { createServer } from 'node:http'"]),
		...(typescript ? ["import type { IncomingMessage, ServerResponse } from 'node:http'"] : [])
	]
	if (adapter === 'standalone') {
		return [
			...align([
				...imports,
				...(typescript ? ["import type { ListenOptions } from 'node:net'"] : []),
				"import { createStandaloneServer } from '@itrocks/sync/standalone'"
			], ' from '),
			'',
			routes(typescript),
			'',
			...align([
				'const { server } = createStandaloneServer({ server: createServer(serveExample) })',
				`const address${typescript ? ': ListenOptions' : ''} = { host: '127.0.0.1', port: 3001 }`
			], ' = '),
			'server.listen(address)'
		].join('\n')
	}

	const type    = (adapter === 'express') ? 'ExpressSyncOptions' : 'FastifySyncOptions'
	const opening = align([
		'let guests = 0',
		`const options${typescript ? (': ' + type) : ''} = {`
	], ' = ').join('\n')
	const options = `${opening}
  server,
  // For signed-in users, use getUser(request) to read the application's authenticated session.
  getUser: () => ({ id: randomUUID(), name: 'Guest ' + (++ guests) })
}
sync(options)`
	const setup = (adapter === 'express')
		? `const app = express()
app.use(serveExample)
const server = createServer(app)

${options}
server.listen(3001, '127.0.0.1')`
		: `const server = fastify()
server.get('/*', (request, reply) => {
  reply.hijack()
  return serveExample(request.raw, reply.raw)
})

${options}
await server.listen({ host: '127.0.0.1', port: 3001 })`
	return [
		...align([
			...imports,
			`import ${adapter} from '${adapter}'`,
			`import { sync } from '@itrocks/sync/${adapter}'`,
			...(typescript ? [`import type { ${type} } from '@itrocks/sync/${adapter}'`] : [])
		], ' from '),
		'',
		routes(typescript),
		'',
		setup
	].join('\n')
}
