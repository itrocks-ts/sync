
export async function copy(text: string, output: HTMLElement)
{
	try {
		await navigator.clipboard.writeText(text)
		output.textContent = 'Copied'
	}
	catch {
		const field = document.createElement('textarea')
		field.value = text
		field.style.position = 'fixed'
		field.style.opacity = '0'
		document.body.append(field)
		field.select()
		const copied = document.execCommand('copy')
		field.remove()
		output.textContent = copied ? 'Copied' : 'Clipboard unavailable'
	}
	setTimeout(() => { output.textContent = '' }, 2000)
}
