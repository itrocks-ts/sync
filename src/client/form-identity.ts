import { domPath }      from './identity.js'
import { pageIdentity } from './identity.js'

export function identifyForms(document: Document, selector: string): Map<HTMLFormElement, string>
{
	const page   = pageIdentity(document.URL)
	const groups = new Map<string, { form: HTMLFormElement, details: string[] }[]>()
	const forms  = new Map<HTMLFormElement, string>()
	for (const form of document.querySelectorAll(selector)) {
		if (!(form instanceof HTMLFormElement)) continue
		const name    = form.getAttribute('name') ?? ''
		const action  = actionIdentity(form, document)
		const details = [name, form.id, action]
		const index   = details.findIndex(Boolean)
		const primary = (index < 0) ? domPath(form, document.documentElement) : details[index]
		const key     = JSON.stringify([page, index, primary])
		const group   = groups.get(key) ?? []
		group.push({ form, details })
		groups.set(key, group)
	}
	for (const [key, group] of groups) {
		for (const { form, details } of group) {
			if (group.length === 1) {
				forms.set(form, key)
				continue
			}
			const repeated = group.filter(entry => entry.details.every((part, index) => part === details[index]))
			const path = (repeated.length > 1) ? domPath(form, document.documentElement) : ''
			forms.set(form, JSON.stringify([page, ...details, path]))
		}
	}
	return forms
}

function actionIdentity(form: HTMLFormElement, document: Document): string
{
	const action = form.getAttribute('action')
	if (!action) return ''
	try {
		return pageIdentity(new URL(action, document.baseURI).href)
	}
	catch {
		return ''
	}
}
