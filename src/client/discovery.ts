import { identifyForms } from './form-identity.js'

export function discoverForms(
	selector: string,
	attach: (form: HTMLFormElement, key: string) => void,
	detach: (key: string) => void,
	session?: (form: HTMLFormElement) => string
): () => void
{
	let active   = new Map<HTMLFormElement, string>()
	const window = document.defaultView
	const abort  = new AbortController()

	function scan(): void
	{
		const next = session ? configuredForms(selector, session) : identifyForms(document, selector)
		for (const [form, key] of active) {
			if (next.get(form) !== key) {
				detach(key)
			}
		}
		for (const [form, key] of next) {
			if (active.get(form) !== key) {
				attach(form, key)
			}
		}
		active = next
	}

	scan()
	const observer = new MutationObserver(records => {
		if ((selector !== 'form') || records.some(changesForms)) {
			scan()
		}
	})
	observer.observe(document, { attributes: true, childList: true, subtree: true })
	window?.addEventListener('popstate', scan, { signal: abort.signal })
	window?.navigation?.addEventListener('currententrychange', scan, { signal: abort.signal })
	return () => {
		abort.abort()
		observer.disconnect()
		active.clear()
	}
}

function changesForms(record: MutationRecord): boolean
{
	const target = record.target
	if (record.type === 'attributes') {
		return (target instanceof HTMLFormElement) && ['action', 'id', 'name'].includes(record.attributeName ?? '')
	}
	if ([...record.addedNodes, ...record.removedNodes].some(node =>
		(node instanceof Element) && ((node instanceof HTMLFormElement) || node.querySelector('form'))
	)) return true

	return (target instanceof Element) && !!target.querySelector('form') && (
		[...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element)
	)
}

function configuredForms(selector: string, session: (form: HTMLFormElement) => string): Map<HTMLFormElement, string>
{
	const forms = new Map<HTMLFormElement, string>()
	const keys  = new Set<string>()
	for (const form of document.querySelectorAll(selector)) {
		if (!(form instanceof HTMLFormElement)) continue

		const key = session(form)
		if (!key || keys.has(key)) continue
		keys.add(key)
		forms.set(form, key)
	}
	return forms
}
