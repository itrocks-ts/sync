import { PERSONAL }      from '../shared/protocol.js'
import { identifyForms } from './form-identity.js'

export function discoverForms(
	selector: string,
	attach:   (form: HTMLFormElement, key: string) => void,
	detach:   (key: string) => void,
	session?: (form: HTMLFormElement) => string,
	personal  = false
): () => void
{
	const abort  = new AbortController()
	let   active = new Map<string, HTMLFormElement>()
	const window = document.defaultView

	function scan(): void
	{
		const forms = session
			? configuredForms(selector, session)
			: identifyForms(document, selector)
		const next = new Map<string, HTMLFormElement>()
		for (const [form, key] of forms) {
			if (key.startsWith(PERSONAL)) continue
			next.set(key, form)
			if (personal && hasPersonalFields(form)) {
				next.set(PERSONAL + key, form)
			}
		}
		for (const [key, form] of active) {
			if (next.get(key) !== form) {
				detach(key)
			}
		}
		for (const [key, form] of next) {
			if (active.get(key) !== form) {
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

function hasPersonalFields(form: HTMLFormElement)
{
	const selector = '[data-sync-personal]'
	if (form.closest(selector) || form.querySelector(selector)) return true
	return !!form.id && [...form.elements].some(control => !form.contains(control) && control.closest(selector))
}

function changesForms(record: MutationRecord): boolean
{
	const target = record.target
	if (record.type === 'attributes') {
		return (record.attributeName === 'data-sync-personal')
			|| (record.attributeName === 'form')
			|| ((target instanceof HTMLFormElement) && ['action', 'id', 'name'].includes(record.attributeName ?? ''))
	}
	const selector = 'form, [data-sync-personal]'
	if (
		[...record.addedNodes, ...record.removedNodes].some(node =>
			(node instanceof Element) && (node.matches(selector) || node.querySelector(selector))
		)
	) return true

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
