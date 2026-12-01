interface Client
{
	id: string
	label: string
	url: URL
}

export interface WindowTab
{
	frame: HTMLIFrameElement
	remove(): void
	select(): void
}

export function bindTabs(list: HTMLElement, select: (tab: HTMLElement) => void)
{
	list.addEventListener('click', event => {
		const target = event.target as Element
		const tab = target.closest<HTMLElement>('[role=tab]')
		if (tab) select(tab)
	})
	list.addEventListener('keydown', event => {
		const tabs = [...list.querySelectorAll<HTMLElement>('[role=tab]')]
		const index = tabs.indexOf(event.target as HTMLElement)
		if (index === -1) return
		const keys: Record<string, number | undefined> = {
			ArrowLeft  : (index + tabs.length - 1) % tabs.length,
			ArrowRight : (index + 1) % tabs.length,
			End        : tabs.length - 1,
			Home       : 0
		}
		const next = keys[event.key]
		if (next === undefined) return
		event.preventDefault()
		select(tabs[next])
	})
}

export function createWindowTabs(popup: Window, clients: readonly Client[])
{
	const { document } = popup
	document.title = 'Sync clients'
	document.documentElement.lang = 'en'
	const style = document.createElement('link')
	style.rel = 'stylesheet'
	style.href = new URL('./dashboard.css', import.meta.url).href
	document.head.append(style)

	const dashboard = document.createElement('main')
	const list      = document.createElement('div')
	const panels    = document.createElement('div')
	const tabs      = new Map<string, WindowTab>()
	dashboard.className = 'dashboard'
	list.setAttribute('role', 'tablist')
	list.setAttribute('aria-label', 'Clients')
	panels.className = 'panels'
	dashboard.append(list, panels)
	document.body.append(dashboard)

	const show = (tab: HTMLElement) => {
		for (const item of list.querySelectorAll<HTMLElement>('[role=tab]')) {
			item.setAttribute('aria-selected', String(item === tab))
			item.tabIndex = (item === tab) ? 0 : -1
		}
		for (const panel of panels.querySelectorAll<HTMLElement>('[role=tabpanel]')) {
			panel.hidden = panel.id !== tab.getAttribute('aria-controls')
			if (!panel.hidden) {
				panel.querySelector('iframe')?.contentWindow?.postMessage({ type: 'demo-panel-visible' }, location.origin)
			}
		}
		tab.focus()
	}
	bindTabs(list, show)

	for (const { id, label, url } of clients) {
		const tab   = document.createElement('button')
		const panel = document.createElement('section')
		const frame = document.createElement('iframe')
		tab.type = 'button'
		tab.id = 'tab-' + id
		tab.textContent = label
		tab.setAttribute('role', 'tab')
		tab.setAttribute('aria-controls', id)
		panel.id = id
		panel.className = 'panel'
		panel.setAttribute('role', 'tabpanel')
		panel.setAttribute('aria-labelledby', tab.id)
		frame.title = label
		frame.allow = 'clipboard-write'
		frame.src = url.href
		panel.append(frame)
		list.append(tab)
		panels.append(panel)
		tabs.set(id, {
			frame,
			remove() {
				const wasSelected = !panel.hidden
				tab.remove()
				panel.remove()
				const first = list.querySelector<HTMLElement>('[role=tab]')
				if (!first) popup.close()
				else if (wasSelected) show(first)
			},
			select: () => show(tab)
		})
	}
	tabs.values().next().value?.select()
	return tabs
}
