import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { addCard, photo, photos, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.add.repeat-after-fold: the same add sent again after it folded is 201 again and a second copy', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const owner = (await addCard(server, titan.scryfall_id)).card;
	const query = `/api/cards?card_id=${randomUUID()}&scryfall_id=${titan.scryfall_id}&foil=0`;
	const send = () =>
		request(server, query, {
			method: 'POST',
			headers: { 'content-type': 'image/jpeg' },
			body: fs.readFileSync(photo('single-zen-21.jpg')),
		});
	// The state: the first request folded into the owner, so no row carries its card id.
	const first = await send();
	assert.deepEqual([first.status, first.body.card.card_id, first.body.card.count], [201, owner.card_id, 2]);

	const again = await send();

	// Phase 6, Validation, row 4: the owner's decision, left as it is.
	assert.equal(again.status, 201);
	assert.deepEqual(
		[again.body.merged, again.body.card.card_id, again.body.card.count],
		[true, owner.card_id, 3],
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[owner.card_id, 3]],
		'a second copy on the same card',
	);
	assert.deepEqual(photos(server), [`${owner.card_id}.jpg`]);
});
