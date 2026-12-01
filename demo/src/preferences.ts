
export type Preference = 'programmingLanguage' | 'webServer'

export function readPreference(key: Preference): string | null
{
	try {
		return localStorage.getItem(key)
	}
	catch {
		return null
	}
}

export function watchPreference(key: Preference, update: () => void): void
{
	window.addEventListener('storage', event => {
		if ((event.storageArea === localStorage) && ((event.key === key) || (event.key === null))) {
			update()
		}
	})
}

export function writePreference(key: Preference, value: string): void
{
	try {
		localStorage.setItem(key, value)
	}
	catch {
		// The controls still work when browser storage is unavailable.
	}
}
