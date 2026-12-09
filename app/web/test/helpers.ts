/**
 * Stand-ins for the few browser globals a unit test may replace: one global
 * at a time, trivial behaviour, written by hand. Nothing here imitates the
 * DOM, a canvas or the service worker; those belong to the browser tests.
 */

/** Pass as the value to run with the global missing altogether. */
export const ABSENT = Symbol('absent');

/**
 * Run `fn` with `globalThis[name]` replaced (or removed), then put back
 * exactly what was there before, also when `fn` throws or rejects.
 */
export async function withGlobal<T>(name: string, value: unknown, fn: () => T | Promise<T>): Promise<T> {
	const before = Object.getOwnPropertyDescriptor(globalThis, name);
	if (value === ABSENT) Reflect.deleteProperty(globalThis, name);
	else Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	try {
		return await fn();
	} finally {
		if (before) Object.defineProperty(globalThis, name, before);
		else Reflect.deleteProperty(globalThis, name);
	}
}

/** An in-memory `localStorage` that records every write. */
export function memoryStorage(initial: Record<string, string> = {}) {
	const items = new Map(Object.entries(initial));
	const writes: string[][] = [];
	return {
		items,
		writes,
		getItem: (key: string) => items.get(key) ?? null,
		setItem(key: string, value: string) {
			writes.push(['set', key, value]);
			items.set(key, value);
		},
		removeItem(key: string) {
			writes.push(['remove', key]);
			items.delete(key);
		},
	};
}

/** A `localStorage` that refuses every call, as a browser with storage blocked does. */
export function blockedStorage() {
	const refuse = () => {
		throw new Error('storage is blocked');
	};
	return { getItem: refuse, setItem: refuse, removeItem: refuse };
}
