import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ABSENT, blockedStorage, memoryStorage, withGlobal } from './helpers.ts';

const KEY = 'mtg-show-user-images';

type ImagePref = typeof import('../src/lib/image-pref.ts');
let instances = 0;

/**
 * The stored value is read once, when the module loads, so every case loads its own
 * instance. The query is added at run time because tsc rejects it in a literal specifier.
 */
async function freshImagePref(): Promise<ImagePref> {
	const specifier = `../src/lib/image-pref.ts?instance=${++instances}`;
	return (await import(specifier)) as ImagePref;
}

test('the preference starts on only when the stored value is exactly true', async () => {
	const startsOn = (stored: Record<string, string>) =>
		withGlobal('localStorage', memoryStorage(stored), async () => (await freshImagePref()).showUserImages());
	assert.equal(await startsOn({ [KEY]: 'true' }), true);
	assert.equal(await startsOn({ [KEY]: 'TRUE' }), false);
	assert.equal(await startsOn({ [KEY]: 'false' }), false);
	assert.equal(await startsOn({}), false, 'nothing stored');
});

test('toggleUserImages flips the preference and stores the new value', async () => {
	const storage = memoryStorage({ [KEY]: 'true' });
	await withGlobal('localStorage', storage, async () => {
		const pref = await freshImagePref();
		pref.toggleUserImages();
		assert.equal(pref.showUserImages(), false);
		assert.equal(storage.items.get(KEY), 'false');
		pref.toggleUserImages();
		assert.equal(pref.showUserImages(), true);
		assert.equal(storage.items.get(KEY), 'true');
	});
});

test('without usable storage the preference starts off and still toggles', async () => {
	for (const [label, storage] of [
		['storage that refuses every call', blockedStorage()],
		['no localStorage at all', ABSENT],
	] as const) {
		await withGlobal('localStorage', storage, async () => {
			const pref = await freshImagePref();
			assert.equal(pref.showUserImages(), false, label);
			assert.doesNotThrow(() => pref.toggleUserImages(), label);
			assert.equal(pref.showUserImages(), true, label);
		});
	}
});
