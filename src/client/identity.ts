
export function domPath(element: Element, root: Element): string
{
	const steps: string[] = []
	for (let node: Element | null = element; node && (node !== root); node = node.parentElement) {
		let index = 0
		for (let previous = node.previousElementSibling; previous; previous = previous.previousElementSibling) {
			if (previous.localName === node.localName) {
				index ++
			}
		}
		steps.unshift(node.localName + ':' + index)
	}
	return steps.join('/')
}

export function newId(): string
{
	if (typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID()
	}
	const bytes = crypto.getRandomValues(new Uint8Array(16))
	bytes[6] = (bytes[6] & 15) | 64
	bytes[8] = (bytes[8] & 63) | 128
	const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
	return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function pageIdentity(url: string): string
{
	const page = new URL(url)
	return page.origin + page.pathname
}
