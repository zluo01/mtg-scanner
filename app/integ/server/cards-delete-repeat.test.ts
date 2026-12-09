import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, printing, request, rows, type Server, startServer } from '../harness/server.ts';

const del = (server: Server, cardId: string, init: RequestInit = {}) =>
	request(server, `/api/cards/${cardId}`, { ...init, method: 'DELETE' });

test('2a.cards.delete.unknown: deleting a card that does not exist answers 404, with or without a body', async (t) => {
	const server = await startServer(t);

	const replies = [
		await del(server, 'nope-404'),
		await del(server, 'nope-404', {
			headers: { 'content-type': 'application/json' },
			body: '{"count_change":1}',
		}),
	];

	// Phase 5, REST API: DELETE /api/cards/:id -> { success: true } (404 if absent).
	assert.deepEqual(
		replies.map((r) => r.status),
		[404, 404],
	);
});

test('2a.cards.delete.twice: the same delete sent twice, one after the other or both at once, answers 200 once and 404 once', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = (await addCard(server, titan.scryfall_id)).card.card_id;

	// Phase 5, REST API: 404 if absent.
	const first = await del(server, id);
	const second = await del(server, id);
	assert.deepEqual([first.status, second.status], [200, 404], 'one after the other');

	for (let run = 0; run < 10; run++) {
		const again = (await addCard(server, titan.scryfall_id)).card.card_id;

		const replies = await Promise.all([del(server, again), del(server, again)]);

		assert.deepEqual(replies.map((r) => r.status).sort(), [200, 404], `run ${run}: at once`);
		assert.deepEqual(rows(server), [], `run ${run}: the card is gone`);
	}
});
