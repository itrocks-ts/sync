type Point = [Node, number]

const blocks = 'address, article, blockquote, div, h1, h2, h3, h4, h5, h6, li, p, pre, section'

export class EditableText
{

	private readonly offsets = new Map<Node, number[]>()
	private readonly lines = new Map<number, Point>()
	private readonly text: { node: Text, start: number, end: number }[] = []
	private length = 0
	private lineStart = true
	private end: Point

	constructor(root: HTMLElement)
	{
		this.end = [root, 0]
		this.lines.set(0, this.end)
		this.visit(root)
	}

	offset(node: Node, offset: number): number | undefined
	{
		const offsets = this.offsets.get(node)
		if (!offsets) return
		return (node instanceof Text) ? offsets[0] + offset : offsets[offset]
	}

	point(offset: number): Point
	{
		for (const part of this.text) {
			if (offset <= part.end) {
				return (offset < part.start)
					? this.lines.get(offset) ?? [part.node, 0]
					: [part.node, offset - part.start]
			}
		}
		return this.lines.get(offset) ?? this.end
	}

	startsEmptyLine(offset: number): boolean
	{
		return (offset > 0) && this.lines.has(offset) && !(this.point(offset)[0] instanceof Text)
	}

	private visit(parent: HTMLElement): void
	{
		const offsets = [this.length]
		let previousBlock = false
		for (const [index, child] of Array.from(parent.childNodes).entries()) {
			const block = (child instanceof HTMLElement) && child.matches(blocks)
			const br    = (child instanceof HTMLElement) && (child.localName === 'br')
			if ((block || previousBlock) && !this.lineStart && !br) {
				this.newline(parent, index)
			}
			if ((child instanceof Text) && child.length) {
				const start = this.length
				this.offsets.set(child, [start])
				this.length += child.length
				this.text.push({ node: child, start, end: this.length })
				this.end = [child, child.length]
				this.lineStart = child.data.endsWith('\n')
			}
			else if (br) {
				this.newline(parent, index + 1)
			}
			else if (child instanceof HTMLElement) {
				this.visit(child)
			}
			offsets.push(this.length)
			previousBlock = block
		}
		this.offsets.set(parent, offsets)
	}

	private newline(parent: HTMLElement, offset: number): void
	{
		this.length ++
		this.lineStart = true
		this.end = [parent, offset]
		this.lines.set(this.length, this.end)
	}

}
