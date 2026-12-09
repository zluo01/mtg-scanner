import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { addCard, photo, photos, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.add.concurrent-with-put-count: a scan and a copy more on the card it folds into, sent at once, both count', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const owner = (await addCard(server, titan.scryfall_id)).card.card_id;
	const jpeg = fs.readFileSync(photo('single-zen-21.jpg'));
	for (let run = 0; run < 10; run++) {
		const before = rows(server)[0]!.count;

		// Phase 6, open decision 12: plus sends the change, never a total. Whichever the server
		// takes first, both copies count.
		const [added, changed] = await Promise.all([
			request(server, `/api/cards?card_id=${randomUUID()}&scryfall_id=${titan.scryfall_id}&foil=0`, {
				method: 'POST',
				headers: { 'content-type': 'image/jpeg' },
				body: jpeg,
			}),
			request(server, `/api/cards/${owner}`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ count_change: 1 }),
			}),
		]);

		assert.deepEqual([added.status, changed.status], [201, 200]);
		assert.deepEqual(
			rows(server).map((r) => [r.card_id, r.count]),
			[[owner, before + 2]],
			'as if one ran before the other: both applied',
		);
		assert.deepEqual(photos(server), [`${owner}.jpg`], 'the card keeps its photo');
	}
});
