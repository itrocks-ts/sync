import { spawn }         from 'node:child_process'
import { watch }         from 'node:fs'
import { fileURLToPath } from 'node:url'

const demo = fileURLToPath(new URL('.', import.meta.url))
const npm  = process.env.npm_execpath
if (!npm) {
	throw new Error('Start the watcher using npm run dev.')
}

let build
let building = false
let changed  = true
let server
let stopping = false
let timer

const watchers = [
	watch(new URL('../src', import.meta.url), { recursive: true }, schedule),
	watch(new URL('./src', import.meta.url), { recursive: true }, schedule),
	watch(new URL('..', import.meta.url), (_event, file) => {
		if (!file || (file === 'package.json') || (file === 'tsconfig.json')) {
			schedule()
		}
	}),
	watch(demo, (_event, file) => {
		if (!file || (file === 'index.html') || (file === 'package.json') || (file === 'tsconfig.json')) {
			schedule()
		}
	})
]

function launch(args)
{
	const child = spawn(process.execPath, args, { cwd: demo, stdio: 'inherit' })
	const done  = new Promise(resolve => child.once('close', code => resolve(code === 0)))
	child.on('error', error => console.error(error))
	return { child, done }
}

async function rebuild()
{
	if (building || stopping) return

	building = true
	try {
		while (changed && !stopping) {
			changed = false
			build   = launch([npm, 'run', 'build'])
			const successful = await build.done
			build = undefined
			if (!successful || changed || stopping) continue

			await terminate(server)
			if (!stopping) {
				server = launch(['dist/server.js'])
			}
		}
	}
	finally {
		building = false
	}
}

function schedule()
{
	changed = true
	clearTimeout(timer)
	timer = setTimeout(() => void rebuild(), 100)
}

async function stop()
{
	stopping = true
	clearTimeout(timer)
	for (const watcher of watchers) {
		watcher.close()
	}
	await Promise.all([terminate(build), terminate(server)])
}

async function terminate(task)
{
	if (!task) return
	if ((task.child.exitCode === null) && (task.child.signalCode === null)) {
		task.child.kill()
	}
	await task.done
}

process.once('SIGINT', stop)
process.once('SIGTERM', stop)
void rebuild()
