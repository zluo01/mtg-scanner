import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEntry } from '@shared/api';
import { createReload } from '../src/lib/library.ts';

/** Loading the library again when the app comes back into view (Phase 6, decision 24). */

const onServer = [{ card_id: 'bolt', count: 1 }] as CardEntry[];

test('coming back loads the library again and shows what the server holds now', async () => {
	const shown: CardEntry[][] = [];
	const { reload } = createReload(
		async () => onServer,
		(cards) => shown.push(cards),
	);
	await reload();
	assert.deepEqual(shown, [onServer]);
});

test('a load that fails leaves the list on screen as it was, and the next return loads again', async () => {
	const shown: CardEntry[][] = [];
	let fails = true;
	const { reload } = createReload(
		async () => {
			if (fails) throw new Error('Network error. Is the server running?');
			return onServer;
		},
		(cards) => shown.push(cards),
	);
	await reload();
	assert.deepEqual(shown, [], 'nothing replaced');
	fails = false;
	await reload();
	assert.deepEqual(shown, [onServer]);
});

test('a change made on this screen while the load is on its way is not undone by it', async () => {
	const shown: CardEntry[][] = [];
	let answer!: (cards: CardEntry[]) => void;
	const { reload, changed } = createReload(
		() => new Promise((resolve) => (answer = resolve)),
		(cards) => shown.push(cards),
	);
	const loading = reload();
	changed(); // "One more copy" pressed meanwhile
	answer(onServer);
	await loading;
	assert.deepEqual(shown, []);
});

test('coming back again while a load is on its way does not start a second one', async () => {
	const answers: ((cards: CardEntry[]) => void)[] = [];
	const { reload } = createReload(
		() => new Promise((resolve) => answers.push(resolve)),
		() => {},
	);
	const first = reload();
	void reload(); // the tab shown and the window focused, together
	assert.equal(answers.length, 1);
	for (const answer of answers) answer(onServer);
	await first;
	void reload();
	assert.equal(answers.length, 2, 'a later return loads again');
});
