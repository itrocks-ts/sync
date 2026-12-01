import { newId }              from '../../dist/client/identity.js'
import { copy }               from './copy.js'
import type { Layout }         from './dashboard-settings.js'
import { readDashboard }      from './dashboard-settings.js'
import { element }            from './element.js'
import { createNetworkButton } from './network-button.js'
import { updateNetworkButton } from './network-button.js'
import { networkControl }     from './network-control.js'
import { setPanelQuery }      from './panel-settings.js'
import { people }             from './people.js'
import type { PluginId }      from './plugin-options.js'
import { pluginSections }     from './plugin-options.js'
import { readPlugins }        from './plugin-options.js'
import { setPluginQuery }     from './plugin-options.js'
import { bindTabs }           from './window-tabs.js'
import { createWindowTabs }   from './window-tabs.js'
import type { WindowTab }     from './window-tabs.js'

interface Arrangement
{
	selected: number
	slots: (string | null)[]
}

interface View
{
	close: HTMLButtonElement
	detach: HTMLButtonElement
	frame: HTMLIFrameElement
	heading: HTMLElement
	inWindow: boolean
	label: string
	network: HTMLButtonElement
	notice: HTMLElement
	offline: boolean
	panel: HTMLElement
	popup: Window | null
	returning: boolean
	tab: HTMLElement
	title: string
	url: URL
	windowTab?: WindowTab
}

const add            = element<HTMLButtonElement>('#add-client')
const addAction      = element('#add-client-action')
const clientTab      = element<HTMLTemplateElement>('#client-tab')
const closeAllDialog = element<HTMLDialogElement>('#close-all-panels')
const demoPanel      = element<HTMLTemplateElement>('#demo-panel')
const emptyPanel     = element<HTMLTemplateElement>('#empty-panel')
const layoutPicker   = element('#panel-layout')
const layoutOptions  = [...layoutPicker.querySelectorAll<HTMLInputElement>('input')]
const message        = element('#workspace-message')
const openHidden     = element<HTMLDialogElement>('#open-hidden-clients')
const openSaved      = element<HTMLButtonElement>('#open-saved-windows')
const panels         = element('#panels')
const pluginList     = element('#plugin-options')
const pluginMaster   = element<HTMLInputElement>('#toggle-plugins')
const pluginSection  = element<HTMLTemplateElement>('#plugin-section')
const pluginTemplate = element<HTMLTemplateElement>('#plugin-option')
const tabs           = element('[role=tablist]')

const settings = new URL(location.href)
const shared   = settings.searchParams.get('room')
const room     = (shared && /^[a-f0-9]{32}$/.test(shared))
	? shared
	: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
settings.searchParams.set('room', room)
settings.searchParams.delete('lang')
const dashboardId = newId().replaceAll('-', '')
const changeNetwork = networkControl(room, dashboardId)
const enabled = readPlugins(settings.searchParams.get('plugins'))
const options = new Map<PluginId, HTMLInputElement>()
for (const { title, plugins } of pluginSections) {
	const section = pluginSection.content.cloneNode(true) as DocumentFragment
	element('h3', section).textContent = title
	pluginList.append(section)

	for (const { id, name, description } of plugins) {
		const row  = pluginTemplate.content.cloneNode(true) as DocumentFragment
		const help = element('.description', row)
		const text = element('.plugin-name', row)
		const box  = element<HTMLInputElement>('input', row)
		help.id          = 'description-' + id
		help.textContent = description
		text.id          = 'plugin-' + id
		text.textContent = name
		box.dataset.plugin = id
		box.checked = enabled.some(option => option.id === id)
		box.setAttribute('aria-describedby', help.id)
		box.setAttribute('aria-labelledby', text.id)
		options.set(id, box)
		pluginList.append(row)
	}
}
let   partialSelection: Set<PluginId> | undefined
const identities = Object.entries(people)
const clientNumbers = identities.map((_, index) => index + 1)
const views    = new Map<string, View>()
const arrangements: Record<Exclude<Layout, 'plain'>, Arrangement> = {
	grid: { selected: 0, slots: [null, null, null, 'server'] },
	side: { selected: 0, slots: [null, null, 'server'] },
	stack: { selected: 0, slots: [null, null] },
	trio: { selected: 0, slots: [null, null, 'server'] }
}
const emptyPanels = arrangements.grid.slots.map((_, slot) => {
	const button = element('button', emptyPanel.content).cloneNode(true) as HTMLButtonElement
	button.dataset.gridSlot = String(slot)
	button.setAttribute('aria-label', 'Select empty panel ' + (slot + 1))
	button.addEventListener('click', () => selectSlot(slot))
	panels.append(button)
	return button
})
const saved = readDashboard(settings.searchParams, identities.length)
let   active: string | null = saved.clients.length ? ('client-' + saved.clients[0]) : null
let   mode = saved.layout

const serverURL = new URL('./server-view.html', import.meta.url)
const serverSections = [['scp', '1'], ['slp', '1'], ['stp', '0']] as const
serverURL.searchParams.set('room', room)
for (const [key, value] of serverSections) {
	if (settings.searchParams.get(key) === value) {
		serverURL.searchParams.set(key, value)
	}
}
const candidate = settings.searchParams.get('candidate')
if (candidate) {
	serverURL.searchParams.set('candidate', candidate)
}
registerView('server', 'Server', 'Server', element('#tab-server'), serverURL, saved.windows.has('server'))
for (const number of saved.clients) {
	addClient(number, saved.windows.has('client-' + number))
}
restorePositions(saved.positions)

function addClient(number: number, inWindow = false, reuseVacant = false)
{
	const id     = 'client-' + number
	const label  = 'Client ' + number
	const tab    = element('button', clientTab.content).cloneNode(true) as HTMLButtonElement
	const url    = new URL('./client.html', import.meta.url)
	const [person, name] = identities[number - 1]
	tab.id = 'tab-' + id
	tab.setAttribute('aria-controls', id)
	tab.textContent = label

	url.searchParams.set('room', room)
	url.searchParams.set('person', person)
	url.searchParams.set('client', label)
	url.searchParams.set('dashboard', dashboardId)
	if (settings.searchParams.get('cp' + number) === '1') {
		url.searchParams.set('cp', '1')
	}
	setPluginQuery(url, settings.searchParams.get('plugins'))

	const following = clientNumbers.slice(number).map(index => views.get('client-' + index)?.tab).find(Boolean)
	tabs.insertBefore(tab, following ?? null)
	registerView(id, label, label + ' · ' + name, tab, url, inWindow)
	updateClientLimit()
	for (const { slots } of Object.values(arrangements)) {
		const empty = slots.findIndex(id => {
			if (id === null) return true
			const occupant = views.get(id)
			return reuseVacant && occupant && (occupant.inWindow || !occupant.frame.hasAttribute('src'))
		})
		if (empty !== -1) {
			slots[empty] = id
		}
	}
	return tab
}

function updateClientLimit()
{
	add.disabled = (views.size - 1) >= identities.length
	addAction.title = add.disabled ? 'The demo supports up to 100 clients' : ''
}

function closePanels(closing: Iterable<[string, View]>)
{
	for (const [id, view] of closing) {
		releaseWindow(view)
		view.returning = false
		if (id === 'server') {
			view.offline = false
			closeView(view)
			continue
		}
		for (const { slots } of Object.values(arrangements)) {
			const index = slots.indexOf(id)
			if (index !== -1) slots[index] = null
		}
		if (active === id) active = null
		views.delete(id)
		view.panel.remove()
		view.tab.remove()
		const number = id.slice('client-'.length)
		settings.searchParams.delete('c' + number)
		settings.searchParams.delete('w' + number)
	}
	updateClientLimit()
	updateNetwork()
	updateSavedWindows()
	layout()
}

function bindPanelAction(button: HTMLButtonElement, single: () => void, multiple: () => void)
{
	let clickTimer: number | undefined
	let holdTimer: number | undefined
	let held = false

	const invoke = () => {
		clearTimeout(clickTimer)
		clickTimer = undefined
		if (!button.isConnected || button.disabled || button.hidden || document.querySelector('dialog[open]')) return
		single()
	}
	const offer = () => {
		clearTimeout(clickTimer)
		clickTimer = undefined
		if (!document.querySelector('dialog[open]')) multiple()
	}
	const cancelHold = () => {
		clearTimeout(holdTimer)
		holdTimer = undefined
	}
	button.addEventListener('pointerdown', event => {
		if (!event.isPrimary || (event.button !== 0)) return
		cancelHold()
		held = false
		holdTimer = window.setTimeout(() => {
			held = true
			offer()
		}, 600)
	})
	for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
		button.addEventListener(type, cancelHold)
	}
	button.addEventListener('contextmenu', event => {
		if ((holdTimer !== undefined) || held) event.preventDefault()
	})
	button.addEventListener('click', event => {
		if (event.detail === 0) {
			invoke()
		}
		else if (held) {
			held = false
		}
		else if (clickTimer !== undefined) {
			offer()
		}
		else {
			clickTimer = window.setTimeout(invoke, 500)
		}
	})
}

function closeView(view: View)
{
	view.inWindow = false
	view.frame.removeAttribute('src')
	view.frame.hidden = true
	view.heading.textContent = ''
	view.heading.removeAttribute('title')
	view.notice.hidden = true
	element<HTMLButtonElement>('[data-return]', view.notice).disabled = false
	updateActions(view)
}

function loadView(view: View)
{
	view.heading.textContent = view.title
	view.heading.title = view.title
	view.frame.hidden = view.inWindow
	view.frame.src = view.url.href
	updateActions(view)
}

function updateActions(view: View)
{
	element('[data-focus]', view.notice).textContent = view.popup ? 'Go to window' : 'Open window'
	element('p', view.notice).textContent = view.popup ? 'Open in another window.' : 'Saved window.'
	const hidden = view.frame.hidden || !view.frame.hasAttribute('src')
	view.network.hidden = hidden && !view.inWindow
	updateNetworkButton(view.network, view.label, view.offline)
	for (const button of [view.detach, view.close]) {
		button.hidden = hidden
		button.disabled = Boolean(view.popup)
	}
}

function reportNetwork(view: View)
{
	detachedTarget(view)?.postMessage({
		type: 'demo-network-state', label: view.label, offline: view.offline
	}, location.origin)
}

function toggleNetwork(view: View)
{
	view.offline = !view.offline
	updateActions(view)
	updateNetwork()
	reportNetwork(view)
}

function updateNetwork()
{
	const panels  = clientNumbers.filter(number => views.has('client-' + number))
	const clients = panels.filter(number => views.get('client-' + number)?.offline)
	changeNetwork({ clients, panels, server: views.get('server')!.offline })
}

function applySelection()
{
	const active = checkedPlugins()
	const all    = active.length === options.size
	const query  = all ? null : active.join(',')
	pluginMaster.checked = all
	pluginMaster.indeterminate = (active.length > 0) && !all
	setPluginQuery(settings, query)
	persistSettings()

	for (const [id, client] of views) {
		if (id === 'server') continue
		setPluginQuery(client.url, query)
		if (client.frame.hasAttribute('src')) {
			sendSelection(client.frame.contentWindow, query)
		}
		if (client.popup && !client.popup.closed) {
			sendSelection(detachedTarget(client), query)
		}
	}
}

function checkedPlugins()
{
	return [...options].filter(([, field]) => field.checked).map(([id]) => id)
}

function focusSlot(id: string)
{
	const slot = split()?.slots.indexOf(id)
	if (slot !== undefined) selectSlot(slot)
}

function layout()
{
	const arrangement = split()
	const slots       = arrangement?.slots ?? [active]
	const focused     = slots[arrangement?.selected ?? 0]
	for (const layout of Object.keys(arrangements)) {
		panels.classList.toggle(layout, layout === mode)
	}
	for (const option of layoutOptions) {
		option.checked = option.value === mode
	}
	for (const [slot, button] of emptyPanels.entries()) {
		const selected = slot === (arrangement?.selected ?? 0)
		button.hidden = slots[slot] !== null
		button.ariaPressed = String(selected)
		button.toggleAttribute('data-grid-active', selected)
		button.style.gridArea = arrangement ? ('slot-' + slot) : ''
	}
	for (const [id, { frame, panel, tab }] of views) {
		const slot     = arrangement?.slots.indexOf(id) ?? -1
		const selected = arrangement ? (slot === arrangement.selected) : (id === active)
		const hidden   = arrangement ? (slot === -1) : !selected
		const revealed = panel.hidden && !hidden
		tab.setAttribute('aria-selected', String(selected))
		tab.tabIndex = (selected || (!focused && (id === 'server'))) ? 0 : -1
		panel.hidden = hidden
		panel.toggleAttribute('data-grid-active', selected)
		panel.style.gridArea = (slot !== -1) ? ('slot-' + slot) : ''
		panel.dataset.gridSlot = String(slot)
		if (revealed) {
			frame.contentWindow?.postMessage({ type: 'demo-panel-visible' }, location.origin)
		}
	}
	persistSettings()
}

function openWindow(view: View)
{
	if (view.popup && !view.popup.closed) return true
	const popup = openPopup(view.url)
	if (!popup) return false
	view.inWindow = true
	view.popup = popup
	updateActions(view)
	updateSavedWindows()
	persistSettings()
	return true
}

function openPopup(url: string | URL = '')
{
	message.hidden = true
	const popup = window.open(url, '_blank', 'popup,width=960,height=740')
	if (!popup) {
		message.textContent = 'Allow pop-ups for this site to open a new window.'
		message.hidden = false
	}
	return popup
}

function hiddenClients()
{
	return [...views].filter(([id, view]) => (id !== 'server') && view.panel.hidden && !view.inWindow)
}

function offerHiddenClients()
{
	const count = hiddenClients().length
	element('#open-hidden-description').textContent = count
		? ('Open ' + count + ((count === 1) ? ' hidden client' : ' hidden clients') + ' in one window with tabs.')
		: 'All clients are already visible or open in a separate window.'
	element<HTMLButtonElement>('[value=open]', openHidden).disabled = !count
	openHidden.showModal()
}

function openHiddenClients()
{
	const clients = hiddenClients()
	if (!clients.length) return
	const popup = openPopup()
	if (!popup) return
	popup.addEventListener('message', receivePanelMessage)
	const group = createWindowTabs(popup, clients.map(([id, view]) => ({
		id, label: view.tab.textContent ?? id, url: view.url
	})))
	for (const [id, view] of clients) {
		view.inWindow = true
		view.popup = popup
		view.windowTab = group.get(id)
		updateActions(view)
	}
	updateSavedWindows()
	persistSettings()
}

function detachedTarget(view: View)
{
	return view.windowTab?.frame.contentWindow ?? view.popup
}

function releaseWindow(view: View)
{
	if (view.popup && !view.popup.closed) {
		if (view.windowTab) view.windowTab.remove()
		else view.popup.close()
	}
	delete view.windowTab
	view.popup = null
}

function openSavedWindows()
{
	for (const view of views.values()) {
		if (view.inWindow && !view.popup && !openWindow(view)) break
	}
	updateSavedWindows()
}

function updateSavedWindows()
{
	openSaved.hidden = ![...views.values()].some(view => view.inWindow && !view.popup)
}

function registerView(id: string, label: string, title: string, tab: HTMLElement, url: URL, inWindow: boolean)
{
	const panel   = element('section', demoPanel.content).cloneNode(true) as HTMLElement
	const heading = element('h2', panel)
	const close   = element<HTMLButtonElement>('[data-close]', panel)
	const detach  = element<HTMLButtonElement>('[data-detach]', panel)
	const frame   = element<HTMLIFrameElement>('iframe', panel)
	const network = createNetworkButton(label, () => toggleNetwork(view))
	const notice  = element('.detached', panel)
	const view: View = {
		close, detach, frame, heading, inWindow, label, network, notice, offline: false, panel,
		popup: null, returning: false, tab, title, url
	}
	panel.id = id
	panel.setAttribute('aria-labelledby', tab.id)
	heading.textContent = title
	heading.title = title
	frame.title = label
	detach.setAttribute('aria-label', 'Open ' + label + ' in new window')
	close.setAttribute('aria-label', 'Close ' + label)
	element('.panel-actions', panel).prepend(network)
	views.set(id, view)
	panel.addEventListener('focusin', () => focusSlot(id))
	panel.addEventListener('pointerdown', () => focusSlot(id))
	if (id === 'server') {
		detach.addEventListener('click', () => openWindow(view))
	}
	else {
		bindPanelAction(detach, () => { openWindow(view) }, offerHiddenClients)
	}
	bindPanelAction(close, () => {
		const slot = split()?.slots.indexOf(id) ?? 0
		closePanels([[id, view]])
		if (id === 'server') tab.focus()
		else if (slot !== -1) emptyPanels[slot].focus()
	}, () => {
		closeAllDialog.returnValue = ''
		closeAllDialog.showModal()
	})
	element('[data-focus]', panel).addEventListener('click', () => {
		if (view.popup && !view.popup.closed) {
			view.popup.focus()
			view.windowTab?.select()
		}
		else {
			openWindow(view)
		}
	})
	element('[data-return]', panel).addEventListener('click', () => restore(view))
	panels.append(panel)
	if (inWindow) {
		frame.hidden = true
		notice.hidden = false
		updateActions(view)
	}
	else {
		loadView(view)
	}
}

function restore(view: View)
{
	if (!view.popup || view.popup.closed) {
		releaseWindow(view)
		closeView(view)
		loadView(view)
		updateSavedWindows()
		persistSettings()
		if (openSaved.hidden) message.hidden = true
		return
	}
	view.returning = true
	element<HTMLButtonElement>('[data-return]', view.notice).disabled = true
	loadView(view)
}

function restorePositions(positions: ReadonlyMap<string, number | null>)
{
	const arrangement = split()
	const slots = arrangement?.slots ?? [active]
	for (const id of positions.keys()) {
		const index = slots.indexOf(id)
		if (index !== -1) slots[index] = null
	}
	for (const [id, slot] of positions) {
		if (slot && (slot <= slots.length)) slots[slot - 1] = id
	}
	if (arrangement) {
		arrangement.selected = Math.max(0, slots.findIndex(Boolean))
	}
	else {
		active = slots[0]
	}
}

function select(tab: HTMLElement)
{
	const id = tab.getAttribute('aria-controls')
	if (!id) return

	const view = views.get(id)
	if (view && !view.inWindow && !view.frame.hasAttribute('src')) {
		loadView(view)
	}
	const arrangement = split()
	if (arrangement) {
		const { selected, slots } = arrangement
		const previous = slots.indexOf(id)
		if ((slots[selected] !== null) && (previous !== -1) && ((mode === 'stack') || (views.size <= slots.length))) {
			arrangement.selected = previous
		}
		else {
			if (previous !== -1) {
				slots[previous] = slots[selected]
			}
			slots[selected] = id
		}
	}
	else {
		active = id
	}
	layout()
	tab.focus()
}

function selectSlot(slot: number)
{
	const arrangement = split()
	if (!arrangement || (slot === -1) || (slot === arrangement.selected)) return
	arrangement.selected = slot
	layout()
}

function sendSelection(target: Window | null, query: string | null)
{
	target?.postMessage({ type: 'demo-plugins', room, plugins: query }, location.origin)
}

function shareURL()
{
	const url = new URL(settings)
	url.hash = ''
	url.search = ''
	setPluginQuery(url, checkedPlugins().join(','))
	writeLayout(url)
	return url
}

function persistSettings()
{
	writeLayout(settings)
	if (settings.href === location.href) return
	history.replaceState(history.state, '', settings)
	window.frameElement?.dispatchEvent(new CustomEvent('demo-variant', {
		detail: { hash: '#sync', search: shareURL().search }
	}))
}

function writeLayout(url: URL)
{
	url.searchParams.delete('clients')
	url.searchParams.set('layout', mode)
	for (const key of [...url.searchParams.keys()]) {
		if (/^cp\d+$/.test(key) && !views.has('client-' + key.slice(2))) {
			url.searchParams.delete(key)
		}
	}
	const slots = split()?.slots ?? [active]
	for (const [id, view] of views) {
		const suffix = (id === 'server') ? 's' : id.slice('client-'.length)
		const panel  = (id === 'server') ? 's' : ('c' + suffix)
		const window = 'w' + suffix
		if (view.inWindow && !view.popup?.closed) {
			url.searchParams.delete(panel)
			url.searchParams.set(window, '')
		}
		else {
			const slot = view.frame.hasAttribute('src') ? slots.indexOf(id) + 1 : 0
			url.searchParams.delete(window)
			url.searchParams.set(panel, slot ? String(slot) : '')
		}
		const query = view.url.searchParams
		if (id === 'server') {
			for (const [key, value] of serverSections) {
				setPanelQuery(url.searchParams, key, query.get(key) === value ? value : null)
			}
		}
		else {
			setPanelQuery(url.searchParams, 'cp' + suffix, query.get('cp') === '1' ? '1' : null)
		}
	}
	url.search = url.search.replace(/([?&]w(?:s|[1-9]\d*))=(?=&|$)/g, '$1')
}

function split(): Arrangement | undefined
{
	return (mode === 'plain') ? undefined : arrangements[mode]
}

function switchLayout(next: Layout)
{
	const arrangement = split()
	if ((next === 'plain') && arrangement) {
		active = arrangement.slots[arrangement.selected]
	}
	mode = next
	layout()
}

pluginMaster.addEventListener('change', () => {
	const active = checkedPlugins()
	const all    = active.length === options.size
	if (active.length && !all) {
		partialSelection = new Set(active)
	}
	for (const [id, field] of options) {
		field.checked = (!active.length && partialSelection) ? partialSelection.has(id) : !all
	}
	applySelection()
})
pluginList.addEventListener('change', applySelection)
applySelection()

layout()
closeAllDialog.addEventListener('close', () => {
	if (closeAllDialog.returnValue !== 'close') return
	closePanels([...views].filter(([id]) => id !== 'server'))
	add.focus()
})
openHidden.addEventListener('submit', event => {
	if ((event.submitter as HTMLButtonElement | null)?.value === 'open') openHiddenClients()
})
openSaved.addEventListener('click', openSavedWindows)
element('#share-link').addEventListener('click', () => {
	updateClosedWindows()
	void copy(shareURL().href, element('#share-status'))
})
setTimeout(openSavedWindows, 0)

bindTabs(tabs, select)
layoutPicker.addEventListener('change', event => {
	const option = event.target as HTMLInputElement
	if (option.checked) switchLayout(option.value as Layout)
})
add.addEventListener('click', () => {
	const number = clientNumbers.find(index => !views.has('client-' + index))
	if (number === undefined) return
	const tab = addClient(number, false, true)
	updateNetwork()
	if (split()) {
		layout()
		tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
	}
	else {
		select(tab)
	}
})
window.addEventListener('message', receivePanelMessage)

function receivePanelMessage(event: MessageEvent)
{
	if (event.origin !== location.origin) return
	if (event.data?.type === 'demo-panel-focus') {
		for (const [id, { frame }] of views) {
			if (event.source !== frame.contentWindow) continue
			focusSlot(id)
			return
		}
	}
	const type = event.data?.type
	if ((type !== 'demo-view') && (type !== 'demo-network-toggle')) return
	for (const [id, view] of views) {
		const embedded = event.source === view.frame.contentWindow
		const detached = view.popup && (event.source === detachedTarget(view))
		if (!embedded && !detached) continue
		if (type === 'demo-network-toggle') {
			if (detached) {
				toggleNetwork(view)
			}
			return
		}
		if (typeof event.data.url !== 'string') return
		const url = new URL(event.data.url, location.href)
		if (
			(url.origin !== location.origin) || (url.pathname !== view.url.pathname)
			|| (url.searchParams.get('room') !== room)
		) return
		if (detached) {
			reportNetwork(view)
		}
		const query = settings.searchParams.get('plugins')
		if ((id !== 'server') && (url.searchParams.get('plugins') !== query)) {
			sendSelection(embedded ? view.frame.contentWindow : detachedTarget(view), query)
			return
		}
		// Ignore settings from the old copy when the new copy is taking over.
		if ((embedded && !view.frame.hidden) || (embedded && view.returning) || (detached && !view.returning)) {
			view.url = url
			persistSettings()
		}
		if (!event.data.ready) return
		if (detached && !view.returning) {
			view.frame.hidden = true
			view.frame.removeAttribute('src')
			view.notice.hidden = false
			updateActions(view)
		}
		if (embedded && view.returning) {
			releaseWindow(view)
			view.inWindow = false
			view.returning = false
			view.frame.hidden = false
			view.notice.hidden = true
			element<HTMLButtonElement>('[data-return]', view.notice).disabled = false
			updateActions(view)
			persistSettings()
		}
		return
	}
}

function updateClosedWindows()
{
	const closed: [string, View][] = []
	for (const [id, view] of views) {
		if (!view.popup?.closed) continue
		releaseWindow(view)
		view.inWindow = false
		if (!view.returning) {
			closed.push([id, view])
		}
		else {
			updateActions(view)
			persistSettings()
		}
	}
	if (closed.length) closePanels(closed)
}

setInterval(updateClosedWindows, 300)
