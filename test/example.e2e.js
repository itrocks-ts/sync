import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { rm } from 'node:fs/promises'
import { symlink } from 'node:fs/promises'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'

import { clientCode } from '../demo/dist/client-code.js'
import { serverCode } from '../demo/dist/server-code.js'
import { errorsIn, eventually, observeWire, openBrowser } from './browser-helpers.js'

test('the example files share a form between a file URL and an HTTP page', async t => {
	const folder = await mkdtemp(join(tmpdir(), 'sync-example-'))
	t.after(() => rm(folder, { recursive: true, force: true }))
	const scope = join(folder, 'node_modules', '@itrocks')
	await mkdir(scope, { recursive: true })
	await symlink(fileURLToPath(new URL('../', import.meta.url)), join(scope, 'sync'), 'junction')

	const listener = createServer().listen(0, '127.0.0.1')
	await once(listener, 'listening')
	const port = listener.address().port
	await new Promise(resolve => listener.close(resolve))

	const html = await readFile(new URL('../demo/dist/example.html', import.meta.url), 'utf8')
	const scripts = {
		'client.js': clientCode(['rows', 'fields', 'cursor', 'presence', 'hilight'], false),
		'index.html': html,
		'server.mjs': serverCode('standalone', false)
	}
	const plugins = ['cursor()', 'fields()', 'hilight()', "presence({ selector: '#participants' })", 'rows()']
	for (const call of plugins) {
		assert.ok(scripts['client.js'].includes('    ' + call + ','))
	}
	await Promise.all(Object.entries(scripts).map(([name, code]) =>
		writeFile(join(folder, name), code.replaceAll('3001', String(port)))))
	const child = spawn(process.execPath, ['server.mjs'], { cwd: folder, stdio: 'inherit' })
	const closed = once(child, 'close')
	t.after(async () => {
		child.kill()
		await closed
	})
	const site = 'http://127.0.0.1:' + port
	await eventually(async () => (await fetch(site)).ok, 'The copied server script starts')
	const browser = await openBrowser(t)
	const local   = await browser.newPage()
	const served  = await browser.newPage()
	errorsIn(t, local, served)
	const wires = [local, served].map(observeWire)
	await Promise.all([local.goto(pathToFileURL(join(folder, 'index.html')).href), served.goto(site)])
	await eventually(() => wires.every(wire => wire.some(message => message.type === 'history')), 'Both forms join')
	await Promise.all([local, served].map(page => page.locator('#participants > [title]').waitFor()))
	await local.getByLabel('Request title').fill('Edit from the local file')
	await eventually(async () => await served.getByLabel('Request title').inputValue() === 'Edit from the local file',
		'The served form receives the edit from the local file')
	await served.getByLabel('Notes').fill('Edit from the served page')
	await eventually(async () => await local.getByLabel('Notes').inputValue() === 'Edit from the served page',
		'The local file receives the edit from the served form')
})
