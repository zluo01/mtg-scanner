import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isTheme, resolveTheme, setTheme, THEME_KEY, THEME_OPTIONS, theme } from '../src/lib/theme.ts';
import { blockedStorage, memoryStorage, withGlobal } from './helpers.ts';

test('resolveTheme follows the OS only for "system"', () => {
	assert.equal(resolveTheme('system', true), 'dark');
	assert.equal(resolveTheme('system', false), 'light');
	assert.equal(resolveTheme('light', true), 'light');
	assert.equal(resolveTheme('dark', false), 'dark');
});

test('isTheme accepts only the three values', () => {
	for (const o of THEME_OPTIONS) assert.ok(isTheme(o.value));
	assert.equal(isTheme('auto'), false);
	assert.equal(isTheme(null), false);
});

test('setTheme stores a forced theme under THEME_KEY and removes the key for system', async () => {
	const storage = memoryStorage();
	await withGlobal('localStorage', storage, () => {
		setTheme('dark');
		assert.equal(theme(), 'dark');
		assert.deepEqual(storage.writes, [['set', THEME_KEY, 'dark']]);
		setTheme('system');
		assert.equal(theme(), 'system');
		assert.deepEqual(storage.writes.at(-1), ['remove', THEME_KEY]);
		setTheme('light');
		assert.equal(theme(), 'light');
		assert.deepEqual(storage.writes.at(-1), ['set', THEME_KEY, 'light']);
		assert.equal(storage.writes.length, 3);
	});
});

test('setTheme still switches when storage refuses the write', async () => {
	await withGlobal('localStorage', blockedStorage(), () => {
		assert.doesNotThrow(() => setTheme('dark'));
		assert.equal(theme(), 'dark');
		assert.doesNotThrow(() => setTheme('light'));
		assert.equal(theme(), 'light');
		assert.doesNotThrow(() => setTheme('system'));
		assert.equal(theme(), 'system');
	});
});

test('the script in index.html reads the stored theme under THEME_KEY', () => {
	const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
	assert.ok(
		html.includes(`localStorage.getItem('${THEME_KEY}')`),
		`index.html should read localStorage under '${THEME_KEY}'`,
	);
});
