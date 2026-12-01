
export type FindNamingIndex =
	(names: readonly string[], siblings: readonly (readonly string[])[]) => NamingIndex | undefined

export interface NamingIndex
{
	index: string
	prefix: string
	previous: string
}

interface Evidence
{
	fields: Set<string>
	previous: string
}

interface Candidate
{
	index: NamingIndex
	score: number[]
}

export function findNamingIndex(
	names: readonly string[], siblings: readonly (readonly string[])[]
): NamingIndex | undefined
{
	const patterns = rowPatterns(names)
	const peers    = siblings.map(rowPatterns)
	let   match: Candidate | undefined

	for (const [prefix, { fields, previous }] of patterns) {
		const values = new Set([previous])
		let   size   = 0
		let   max    = BigInt(previous)

		for (const row of peers) {
			const evidence = row.get(prefix)
			if (!evidence || ![...evidence.fields].some(field => fields.has(field))) continue
			values.add(evidence.previous)
			const number = BigInt(evidence.previous)
			if (number > max) {
				max = number
			}
			size ++
		}

		const varies = values.size > 1
		if (!varies && (fields.size < 2) && !size) continue
		// Varying outer indices cover their nested fields. Without variation, preserve fixed outer indices.
		const score = [Number(varies), fields.size, size, varies ? -prefix.length : prefix.length]
		const index = (max + 1n).toString().padStart(previous.length, '0')
		const candidate = { index: { index, prefix, previous }, score }
		if (!match || isBetter(candidate, match)) {
			match = candidate
		}
	}

	return match?.index
}

function isBetter(first: Candidate, second: Candidate): boolean
{
	const difference = first.score.findIndex((value, index) => value !== second.score[index])
	return (difference >= 0)
		? (first.score[difference] > second.score[difference])
		: (first.index.prefix < second.index.prefix)
}

function rowPatterns(names: readonly string[]): Map<string, Evidence>
{
	const patterns = new Map<string, Evidence>()
	const invalid  = new Set<string>()
	for (const name of names) {
		const tokens = name.matchAll(/\[(\d+)(?=\])|\.(\d+)(?=\.|\[|$)/g)
		for (const token of tokens) {
			const previous = token[1] ?? token[2]
			const offset   = token.index + 1
			const prefix   = name.slice(0, offset)
			const field    = name.slice(offset + previous.length).replace(/\[\d+\]|\.\d+(?=\.|\[|$)/g, '#')
			const evidence = patterns.get(prefix)
			if (!evidence) {
				patterns.set(prefix, { fields: new Set([field]), previous })
			}
			else if (evidence.previous === previous) {
				evidence.fields.add(field)
			}
			else {
				invalid.add(prefix)
			}
		}
	}
	for (const prefix of invalid) {
		patterns.delete(prefix)
	}

	return patterns
}
