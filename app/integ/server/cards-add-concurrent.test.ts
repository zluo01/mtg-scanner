import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { photo, photos, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.add.concurrent-same-new-printing: scans of one new printing sent at once leave one card holding every copy, and one photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));
	const add = (id: string) =>
		request(server, `/api/cards?card_id=${id}&scryfall_id=${titan.scryfall_id}&foil=0`, {
			method: 'POST',
			headers: { 'content-type': 'image/jpeg' },
			body: jpeg,
		});

	// Two at once and five at once, a few times each: the order the requests meet in is the server's.
	for (const n of [2, 5, 2, 5, 2, 5]) {
		const ids: string[] = Array.from({ length: n }, () => randomUUID());

		const replies = await Promise.all(ids.map(add));

		assert.deepEqual(
			replies.map((r) => r.status),
			ids.map(() => 201),
		);
		const [card, ...others] = rows(server);
		assert.equal(others.length, 0, `${n} at once: one card`);
		assert.equal(card!.count, n, `${n} at once: every copy`);
		assert.ok(ids.includes(card!.card_id), 'the card of one of the requests');
		assert.deepEqual(
			replies.map((r) => [r.body.card.card_id, r.body.merged]),
			ids.map((id) => [card!.card_id, id !== card!.card_id]),
			'each answer names that card; only its own request created it',
		);
		assert.deepEqual(photos(server), [`${card!.card_id}.jpg`], `${n} at once: one photo, the card's`);
		// Back to the state: the printing not in the library.
		assert.equal((await request(server, `/api/cards/${card!.card_id}`, { method: 'DELETE' })).status, 200);
	}
});
