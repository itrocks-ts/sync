const assert       = require('node:assert/strict')
const { mkdir }    = require('node:fs/promises')
const { mkdtemp }  = require('node:fs/promises')
const { writeFile } = require('node:fs/promises')
const { createRequire } = require('node:module')
const { tmpdir }   = require('node:os')
const { join }     = require('node:path')
const framework    = require.resolve('@itrocks/framework')
const appRequire   = createRequire(framework)
const { beforeFrameworkRun, servers } = require(framework)

let directory
let configuration
beforeFrameworkRun(async () => {
	const { config } = appRequire('@itrocks/config')
	const { createDataSource } = appRequire('@itrocks/storage')
	const { FastifyServer } = appRequire('@itrocks/fastify')
	const errorHandler = FastifyServer.prototype.errorHandler
	FastifyServer.prototype.errorHandler = function(error, request, reply) {
		console.error(error.stack ?? error)
		return errorHandler.call(this, error, request, reply)
	}

	// The package's config.yaml must be found by the normal framework bootstrap.
	assert.equal(config.sync?.enabled, true)
	if (process.env.SYNC_FIXTURE_DISABLED) {
		config.sync.enabled = false
	}
	const prefix = process.env.SYNC_FIXTURE_PREFIX ?? ''
	const keepsPrefix = process.env.SYNC_FIXTURE_PREFIX_KEPT === '1'
	if (keepsPrefix) config.sync.path = prefix + '/@itrocks/sync'

	directory = await mkdtemp(join(tmpdir(), 'sync-framework-fixture-'))
	const base = '/' + directory
	const importFromApp = `const appRequire = require('node:module').createRequire(${JSON.stringify(framework)})`
	await mkdir(join(directory, 'sessions'))
	await Promise.all([
		writeFile(join(directory, 'record.cjs'), `
			${importFromApp}
			const { File } = appRequire('@itrocks/class-file')
			const { Component } = appRequire('@itrocks/composition')
			class Record {
				title = ''
				lines = []
			}
			File(__filename)(Record)
			Component()(Record.prototype, 'lines')
			exports.Record = Record
		`),
		writeFile(join(directory, 'record.d.ts'), `
			import { Line } from './line.js'
			export declare class Record {
				title: string
				lines: Line[]
			}
		`),
		writeFile(join(directory, 'line.js'), `
			${importFromApp}
			const { File } = appRequire('@itrocks/class-file')
			class Line {
				label = ''
			}
			File(__filename)(Line)
			exports.Line = Line
		`),
		writeFile(join(directory, 'line.d.ts'), 'export declare class Line { label: string }'),
		writeFile(join(directory, 'data.cjs'), `
			let current = 'Original record'
			exports.Memory = class Memory {
				async read(Type, id) {
					return Object.assign(new Type, { id: Number(id), title: current })
				}
			}
			exports.write = value => { current = value }
		`),
		writeFile(join(directory, 'actions.cjs'), `
			${importFromApp}
			const { Action } = appRequire('@itrocks/action')
			const { Response } = appRequire('@itrocks/request-response')
			const data = require('./data.cjs')
			exports.home = function home(request) {
				return new Action().htmlTemplateResponse({}, request, __dirname + '/home.html')
			}
			exports.login = async function login({ request }) {
				await request.session.regenerate()
				const name = request.data.user
				request.session.user = { id: name, login: name }
				return new Response('OK')
			}
			exports.save = async function save(request) {
				data.write(request.data.title)
				return new Response('Saved')
			}
		`),
		writeFile(join(directory, 'home.html'), `
			<!doctype html><html lang="en"><head><title>Form collaboration fixture</title></head>
			<body><main><!--BEGIN--><!--#main-->
			<a href="/sync-fixture-record/1/edit" target="main">Edit fixture</a>
			<a href="/sync-fixture-record/2/edit" target="main">Edit other fixture</a>
			<!--#end--><!--END--></main></body></html>
		`)
	])
	createDataSource({ engine: join(directory, 'data.cjs') })
	config.routes['/sync-fixture-record'] = base + '/record.cjs:Record'
	config.routes['/sync-fixture-record/edit'] = '@itrocks/edit'
	config.routes['/sync-fixture-record/save'] = base + '/actions.cjs:save'
	config.routes['/sync-fixture/home'] = base + '/actions.cjs:home'
	config.routes['/sync-fixture/login'] = base + '/actions.cjs:login'
	config.access = { free: '*' }
	config.server = { host: '127.0.0.1', port: 0, proxyKeepsPrefix: keepsPrefix }
	config.session = { cookie: { sameSite: 'lax' }, path: base + '/sessions', secure: false }
	configuration = { prefix, keepsPrefix }
})

const ready = setInterval(() => {
	const wrapper = servers[0]
	if (!wrapper) return
	clearInterval(ready)
	const { port } = wrapper.server.server.address()
	process.send({ ...configuration, directory, port })
	process.on('message', async message => {
		if (message !== 'close') return
		await wrapper.stop()
		process.exit(0)
	})
}, 20)
