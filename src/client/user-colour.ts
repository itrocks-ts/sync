import type { User } from '../shared/protocol.js'

const palette = ['#3569aa', '#8b49a0', '#2a775d', '#a55325', '#a24466', '#5c58ac', '#5e671c', '#08727d']

export function initials(user: User): string
{
	return user.name.trim().split(/\s+/u).slice(0, 2).map(part => Array.from(part)[0] ?? '').join('').toUpperCase()
}

export function userColour(user: User): string
{
	let hash = 0
	for (const letter of user.id) {
		hash = (((hash * 31) >>> 0) + (letter.codePointAt(0) ?? 0)) >>> 0
	}
	return palette[hash % palette.length]
}
