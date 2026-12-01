import { ComponentControls }        from '@itrocks/edit-components/component-controls.js'
import { DynamicRows }               from '@itrocks/edit-components/dynamic-rows.js'
import { tableByElement }            from '@itrocks/edit-components/table.js'
import { TableEdit }                 from '@itrocks/edit-components/table-edit.js'
import { TableColumnReorder }        from '@itrocks/table/column-reorder.js'
import { addressKey }                from '../../dist/client/field-address.js'
import { targetControl }             from '../../dist/client/field-address.js'
import type { Control }              from '../../dist/client/field-value.js'
import { columnOrder }               from '../../dist/client/index.js'
import type { ConnectionStatus }     from '../../dist/client/index.js'
import { fields }                    from '../../dist/client/index.js'
import { focus }                     from '../../dist/client/index.js'
import { hilight }                   from '../../dist/client/index.js'
import { naming }                    from '../../dist/client/index.js'
import type { Plugin }               from '../../dist/client/index.js'
import { presence }                  from '../../dist/client/index.js'
import { reconciliation }            from '../../dist/client/index.js'
import { rowOrder }                  from '../../dist/client/index.js'
import { rows }                      from '../../dist/client/index.js'
import { sync }                      from '../../dist/client/index.js'
import { rememberedCursor }          from '../../dist/client/plugins/cursor/index.js'
import { trackTextSelection }        from '../../dist/client/plugins/cursor/local-selection.js'
import { rememberedRange }           from '../../dist/client/plugins/range/index.js'
import { DEFAULT_PATH }              from '../../dist/shared/protocol.js'
import { clientCode }               from './client-code.js'
import { copy }                      from './copy.js'
import { element }                   from './element.js'
import { bindDetachedNetwork }       from './network-button.js'
import { demoPerson }                from './people.js'
import { presenceSelector }          from './plugin-options.js'
import { readPlugins }               from './plugin-options.js'
import { setPluginQuery }            from './plugin-options.js'
import { readPreference }           from './preferences.js'
import { watchPreference }          from './preferences.js'
import { writePreference }          from './preferences.js'
import type { RuntimeSnapshot }      from './runtime-state.js'
import { socketURL }                 from './runtime.js'
import { watchRuntime }              from './runtime.js'
import './panel-focus.js'
import { bindPanel }                 from './panel-settings.js'

export type PrismToken = string | { content: PrismToken | PrismToken[], type: string }
type SavedRow = Record<string, unknown>

declare global
{
	interface Window
	{
		Prism?: {
			highlightElement(element: Element): void
			languages: { json?: object }
			tokenize(text: string, grammar: object): PrismToken[]
		}
	}
}

const demoFocus = withDemoNames(rememberFocus(focus()))
const factories = {
	columnOrder, cursor: () => rememberedCursor(textSelection), fields, focus: () => demoFocus, hilight,
	naming, presence: () => withDemoNames(presence({ selector: presenceSelector })),
	range: () => rememberedRange(textSelection), reconciliation, rowOrder, rows
}
const initial = [
	{ id: 'OF-101', item: 'A4 printer paper', location: 'Administration', quantity: '4', ready: true },
	{ id: 'OF-102', item: 'Black pens', location: 'Finance', quantity: '12', ready: true },
	{ id: 'OF-103', item: 'A5 notebooks', location: 'Operations', quantity: '8', ready: false }
]

const body        = element<HTMLTableSectionElement>('#inventory-rows')
const form        = element<HTMLFormElement>('#inventory-form')
const textSelection = trackTextSelection(form, { className: 'demo-text-selection', rememberOnBlur: true })
const notes       = element('#delivery-notes')
const noteTemplate = element<HTMLTemplateElement>('#delivery-notes + template', form)
const table       = element<HTMLTableElement>('table.inventory', form)
const template    = element<HTMLTemplateElement>('table.inventory + template', form)
const source      = element('#source-code')
const sourceFile  = element('#source-file')
const copyCode    = element<HTMLButtonElement>('#copy')
const language    = element('#source-language')
const htmlLanguage = element<HTMLInputElement>('[value=html]', language)
const tsLanguage   = element<HTMLInputElement>('[value=ts]', language)
const settings    = new URL(location.href)
const room        = settings.searchParams.get('room')
const host        = (window.parent === window) ? window.opener : window.parent
const collectionPlugins = new Set(['columnOrder', 'naming', 'reconciliation', 'rowOrder', 'rows'])
let   activeEndpoint: string | undefined
let   connectionStatus: ConnectionStatus = 'connecting'
let   currentCode      = ''
let   discoveryFailed  = false
let   exampleHTML: Promise<string> | undefined
let   instance: ReturnType<typeof sync> | undefined
let   runtime: RuntimeSnapshot | undefined

const label = settings.searchParams.get('client')
const requestedPerson = settings.searchParams.get('person')
const person = (requestedPerson && demoPerson(requestedPerson)) ? requestedPerson : 'alex'
if (label) {
	document.title = label + ' · ' + demoPerson(person)
}

for (const [index, row] of (savedRows('saved') ?? initial).entries()) {
	body.append(createRow(row, index, template))
}
const savedNotes = savedRows('saved-notes')
if (savedNotes) {
	notes.replaceChildren(...savedNotes.map((row, index) => createRow(row, index, noteTemplate)))
}

const reorder = new TableColumnReorder({
	isReorderable: header => header.dataset.syncColumn !== 'actions'
})
const tableRows = new DynamicRows({
	prepare: fragment => prepareRow(element('tr', fragment), {}, nextRowIndex(body), table),
	template
})
tableByElement(table, { plugins: [reorder, tableRows, TableEdit, ComponentControls] })

function restart()
{
	const selected = readPlugins(settings.searchParams.get('plugins'))
	element('#order-collections').hidden = !selected.some(({ name }) => collectionPlugins.has(name))
	const showSelection = selected.some(({ name }) => ['cursor', 'focus', 'range'].includes(name))
	textSelection.show(showSelection)
	updateSettings()
	updateSource()
	if (!runtime) return

	instance?.destroy()
	const server = socketURL(demoSyncPath(), runtime)
	activeEndpoint = server.href
	instance = sync({
		endpoint: server,
		onStatus(status) {
			connectionStatus = status
			renderConnection()
			if (status === 'connected') {
				reportSettings(true)
			}
		},
		plugins: selected.map(({ name }) => factories[name]()),
		...(room ? { session: () => 'demo:' + room } : {})
	})
}

function renderConnection()
{
	const unavailable = discoveryFailed && (connectionStatus !== 'connected')
	const connection  = element('#connection')
	connection.dataset.status = unavailable ? 'unavailable' : connectionStatus
	connection.hidden = !unavailable
	connection.textContent = unavailable ? 'Server unavailable' : ''
}

function demoSyncPath()
{
	const query = new URLSearchParams({ person })
	const dashboard = settings.searchParams.get('dashboard')
	if (room) {
		query.set('room', room)
	}
	if (dashboard) {
		query.set('dashboard', dashboard)
	}
	return DEFAULT_PATH + '?' + query
}

function reportSettings(ready: boolean)
{
	host?.postMessage({ type: 'demo-view', ready, url: settings.href }, location.origin)
}

function nextRowIndex(container: HTMLElement)
{
	const numbers = Array.from(container.querySelectorAll<HTMLInputElement>('input[type=hidden]'),
		input => Number(input.name.match(/\[(\d+)\]/)?.[1]))
	return Math.max(-1, ...numbers.filter(Number.isFinite)) + 1
}

function createRow(data: SavedRow, index: number, rowTemplate: HTMLTemplateElement)
{
	const row = element('tr, li', rowTemplate.content).cloneNode(true) as HTMLElement
	prepareRow(row, data, index, (rowTemplate === template) ? table : undefined)
	return row
}

function prepareRow(row: HTMLElement, data: SavedRow, index: number, orderedTable?: HTMLTableElement)
{
	const inputs = row.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[name]')
	for (const input of inputs) {
		input.name = input.name.replace('[0]', '[' + index + ']')
		if (input.id) {
			input.id = input.id.replace(/-0$/, '-' + index)
		}
		const value = data[input.dataset.field ?? '']
		if (input.type === 'hidden') {
			input.value = String(data.id ?? '')
		}
		else if ((input instanceof HTMLInputElement) && (input.type === 'checkbox')) {
			input.checked = Boolean(value)
		}
		else {
			input.value = String(value ?? '')
		}
	}
	for (const label of row.querySelectorAll('label')) {
		label.htmlFor = label.htmlFor.replace(/-0$/, '-' + index)
	}
	if ((row instanceof HTMLTableRowElement) && orderedTable?.tHead) {
		const cells = Array.from(row.cells)
		for (const header of orderedTable.tHead.rows[0].cells) {
			const cell = cells.find(cell => cell.dataset.syncColumn === header.dataset.syncColumn)
			if (cell) {
				row.append(cell)
			}
		}
	}
}

function savedRows(parameter: string): SavedRow[] | undefined
{
	try {
		const rows: unknown = JSON.parse(settings.searchParams.get(parameter) ?? 'null')
		if (Array.isArray(rows) && rows.every(row => row && (typeof row === 'object'))) return rows
	}
	catch {
		// A link without a valid saved copy uses the sample request.
	}
}

function rememberFocus(plugin: Plugin): Plugin
{
	let remembered: Control | undefined
	return {
		name: plugin.name,
		init(context) {
			const { addresses, form } = context
			const abort = new AbortController()
			// The real plugin still renders remote focus. The demo publishes its remembered field.
			const lifecycle = plugin.init({ ...context, focus() {} })
			let marked: Control | undefined

			function mark(control: Control | undefined)
			{
				if (control === marked) return
				const previous = marked
				marked = control
				context.mute(() => {
					previous?.removeAttribute('data-demo-focus')
					control?.setAttribute('data-demo-focus', '')
				})
			}

			function report()
			{
				if (remembered && !form.contains(remembered)) {
					remembered = undefined
				}
				const control = (remembered && !remembered.closest('[hidden]')) ? remembered : undefined
				const address = control && addresses.address(control)
				mark(address ? control : undefined)
				context.focus(address ? addressKey(address) : null)
			}

			function remember(target: EventTarget | null)
			{
				const control = targetControl(target)
				if (context.muted() || !control || !addresses.address(control)) return
				remembered = control
				report()
			}

			form.addEventListener('focusin', event => remember(event.target), { signal: abort.signal })
			window.addEventListener('message', event => {
				if (
					(event.origin === location.origin) && (event.source === window.parent)
					&& (event.data?.type === 'demo-panel-visible')
				) {
					requestAnimationFrame(() => {
						if (!abort.signal.aborted) {
							context.changed()
						}
					})
				}
			}, { signal: abort.signal })
			if (form.ownerDocument.hasFocus()) {
				remember(form.ownerDocument.activeElement)
			}
			report()

			return {
				...lifecycle,
				destroy() {
					abort.abort()
					lifecycle.destroy?.()
					mark(undefined)
					context.focus(null)
				},
				flush(source) {
					report()
					lifecycle.flush?.(source)
				}
			}
		}
	}
}

function updateSettings()
{
	settings.searchParams.set('person', person)
	settings.searchParams.delete('lang')
	history.replaceState(null, '', settings)
	reportSettings(false)
}

function displayLanguage(value: string | null)
{
	const selected = ((value === 'ts') || (value === 'html')) ? value : 'js'
	for (const option of language.querySelectorAll<HTMLInputElement>('input')) {
		option.checked = option.value === selected
	}
}

function updateSource()
{
	if (htmlLanguage.checked) {
		sourceFile.textContent = 'index.html'
		renderSource('', 'markup')
		void showHTML()
		return
	}
	const typescript = tsLanguage.checked
	const selected   = readPlugins(settings.searchParams.get('plugins')).map(({ name }) => name)
	sourceFile.textContent = typescript ? 'client.ts' : 'client.js'
	renderSource(clientCode(selected, typescript), 'javascript')
}

function renderSource(code: string, format: string)
{
	currentCode = code
	copyCode.disabled = !code
	source.textContent = code
	source.className = 'language-' + format
	window.Prism?.highlightElement(source)
}

async function showHTML()
{
	try {
		exampleHTML ??= fetch(new URL('./example.html', import.meta.url)).then(response => {
			if (!response.ok) {
				throw new Error('Could not load the HTML example')
			}
			return response.text()
		})
		const code = await exampleHTML
		if (htmlLanguage.checked) {
			renderSource(code, 'markup')
		}
	}
	catch {
		exampleHTML = undefined
		if (htmlLanguage.checked) {
			source.textContent = 'Could not load the HTML example.'
		}
	}
}

function withDemoNames(plugin: Plugin): Plugin
{
	return {
		name: plugin.name,
		init(context) {
			const lifecycle = plugin.init(context)
			return {
				...lifecycle,
				presence(participants, self) {
					// A running demo server may still report names from an earlier catalogue.
					lifecycle.presence?.(participants.map(participant => {
						const name = demoPerson(participant.user.id)
						if (!name || (name === participant.user.name)) return participant
						return { ...participant, user: { ...participant.user, name } }
					}), self)
				}
			}
		}
	}
}

window.addEventListener('message', event => {
	const data = event.data
	if ((event.origin !== location.origin) || (event.source !== host) || (data?.room !== room)) return
	if (
		(data.type !== 'demo-plugins')
		|| ((typeof data.plugins !== 'string') && (data.plugins !== null))
		|| (settings.searchParams.get('plugins') === data.plugins)
	) return

	setPluginQuery(settings, data.plugins)
	restart()
})
language.addEventListener('change', event => {
	if (!(event.target instanceof HTMLInputElement)) return
	writePreference('programmingLanguage', event.target.value)
	updateSource()
})
copyCode.addEventListener('click', () => copy(currentCode, element('#copy-status')))
element('#add-delivery-note').addEventListener('click', () => {
	notes.append(createRow({}, nextRowIndex(notes), noteTemplate))
})
element('#add-row').addEventListener('click', () => tableRows.insert(null))
notes.addEventListener('click', event => {
	const button = (event.target instanceof Element) ? event.target.closest('button') : null
	const note   = button?.closest('li')
	if (!button || !note) return
	if (button.hasAttribute('data-remove-note')) {
		note.remove()
	}
	else if (button.dataset.moveNote === '-1') {
		note.previousElementSibling?.before(note)
	}
	else if (button.dataset.moveNote === '1') {
		note.nextElementSibling?.after(note)
	}
})
form.addEventListener('submit', event => event.preventDefault())
form.addEventListener('click', event => {
	const button = (event.target instanceof Element) ? event.target.closest('button') : null
	const row    = button?.closest('tr')
	if (!button || !row) return
	if (button.hasAttribute('data-remove-row')) {
		tableRows.remove([row])
	}
	else if (button.dataset.moveRow === '-1') {
		row.previousElementSibling?.before(row)
	}
	else if (button.dataset.moveRow === '1') {
		row.nextElementSibling?.after(row)
	}
	else if (button.hasAttribute('data-move-column')) {
		const header = button.closest('th')
		if (!header) return

		const next   = (header.cellIndex + 1) % (row.cells.length - 1)
		reorder.moveColumn(header, next)
	}
})

watchPreference('programmingLanguage', () => {
	displayLanguage(readPreference('programmingLanguage'))
	updateSource()
})
displayLanguage(readPreference('programmingLanguage'))
bindPanel(element<HTMLDetailsElement>('.code-example'), settings.searchParams, 'cp', updateSettings)
bindDetachedNetwork(host, element('.preview > .network-actions'))
reportSettings(false)
restart()
watchRuntime(snapshot => {
	discoveryFailed = Boolean(snapshot.unavailable)
	if (discoveryFailed) {
		renderConnection()
		return
	}
	if (snapshot.managed && !snapshot.reference) return
	runtime = snapshot
	if (!instance || (socketURL(demoSyncPath(), runtime).href !== activeEndpoint)) {
		restart()
	}
	else {
		renderConnection()
	}
})
