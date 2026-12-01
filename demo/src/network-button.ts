
export function bindDetachedNetwork(host: Window | null, panel: HTMLElement)
{
	if (!host) return

	let button: HTMLButtonElement | undefined
	window.addEventListener('message', event => {
		if ((event.origin !== location.origin) || (event.source !== host)) return
		const { label, offline, type } = event.data ?? {}
		if ((type !== 'demo-network-state') || (typeof label !== 'string') || (typeof offline !== 'boolean')) return

		if (!button) {
			button = createNetworkButton(label, () => host.postMessage({ type: 'demo-network-toggle' }, location.origin))
			panel.append(button)
		}
		updateNetworkButton(button, label, offline)
	})
}

export function createNetworkButton(label: string, toggle: () => void): HTMLButtonElement
{
	const button = document.createElement('button')
	button.type = 'button'
	button.setAttribute('data-network', '')
	button.setAttribute('aria-label', label + ' network')
	button.innerHTML = `
		<svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none"
			stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
			<path d="M3 8a14 14 0 0 1 18 0M6 12a9.5 9.5 0 0 1 12 0m-9 4a5 5 0 0 1 6 0m-3 3h0"/>
			<path class="network-cross" d="m15 15 7 7m0-7-7 7"/>
		</svg>
	`
	button.addEventListener('click', toggle)
	return button
}

export function updateNetworkButton(button: HTMLButtonElement, label: string, offline: boolean)
{
	button.ariaPressed = String(!offline)
	button.title = (offline ? 'Restore ' : 'Disconnect ') + label + ' network'
}
