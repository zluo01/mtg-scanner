import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { TRAINING } from '../harness/config.ts';
import { addCard, importCards, printing, request, snapshot, startServer } from '../harness/server.ts';

const reference = (name: string) => fs.readFileSync(path.join(TRAINING, '_data/scryfall/images', name));

test('2a.cards.identify.stores-nothing: identifying a photo twice, of a card the library does not hold or of one it holds with or without a photo, stores nothing and answers the same both times', async (t) => {
	const server = await startServer(t);
	// Two cards: a scan of Inferno Titan with its photo, and an imported card without one.
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	await importCards(server, 'Count,Name,Edition,Collector Number\n2,Wings of Aesthir,me2,199\n');
	const before = snapshot(server);

	for (const [card, jpeg] of [
		['Kor Outfitter, not held', reference('zen-21.jpg')],
		['Inferno Titan, held with a photo', reference('m11-146.jpg')],
		['Wings of Aesthir, held without one', reference('me2-199.jpg')],
	] as const) {
		const identify = () =>
			request(server, '/api/identify', {
				method: 'POST',
				headers: { 'content-type': 'image/jpeg' },
				body: jpeg,
			});

		const first = await identify();
		const second = await identify();

		assert.deepEqual([first.status, second.status], [200, 200], card);
		assert.deepEqual(second.body, first.body, `${card}: the same answer both times`);
		// AGENTS.md rule 8: nothing is stored until the user confirms.
		assert.deepEqual(snapshot(server), before, `${card}: no row and no photo stored or changed`);
	}
});
