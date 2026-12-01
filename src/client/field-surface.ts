
export function fieldSurface(control: HTMLElement, form: HTMLFormElement, item?: Element): HTMLElement
{
	const document = control.ownerDocument
	const view     = document.defaultView
	for (
		let element: HTMLElement | null = control;
		element && (element !== form) && (element !== document.body);
		element = element.parentElement
	) {
		if ((element === item) || element.matches('td, th, li')) return element
		if (view && hasBorder(view.getComputedStyle(element))) return element
	}
	return control
}

function hasBorder(style: CSSStyleDeclaration): boolean
{
	return ['top', 'right', 'bottom', 'left'].some(side => {
		const border = 'border-' + side + '-'
		const type   = style.getPropertyValue(border + 'style')
		const color  = style.getPropertyValue(border + 'color')
		return (type !== 'none') && (type !== 'hidden') && (parseFloat(style.getPropertyValue(border + 'width')) > 0)
			&& (color !== 'transparent') && !/^rgba\([^)]*,\s*0\)$/.test(color)
	})
}
