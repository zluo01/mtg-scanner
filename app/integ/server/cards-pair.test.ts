import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { addCard, photo, printing, raw, request, rows, type Server, startServer } from '../harness/server.ts';

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

const del = (server: Server, cardId: string) => request(server, `/api/cards/${cardId}`, { method: 'DELETE' });

test('2a.cards.pair.add-update-delete: a new card added, given a copy more, then deleted: 201, 200 at x2, 200; then the card and its photo are gone', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = randomUUID();

	const added = await request(server, `/api/cards?card_id=${id}&scryfall_id=${titan.scryfall_id}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo('single-m11-146.jpg')),
	});
	// Phase 6, open decision 12: plus sends the change.
	const changed = await put(server, id, { count_change: 1 });
	const deleted = await del(server, id);

	// Phase 5, REST API.
	assert.deepEqual([added.status, added.body.merged], [201, false]);
	assert.deepEqual([changed.status, changed.body.card?.count], [200, 2]);
	assert.deepEqual([deleted.status, deleted.body], [200, { success: true }]);
	// Gone; which status each request is answered with is not stated.
	const card = await request(server, `/api/cards/${id}`);
	const scan = await raw(server, `GET /scans/${id}.jpg HTTP/1.1`);
	assert.ok(card.status < 200 || card.status >= 300, `the card is gone: not a 2xx (${card.status})`);
	assert.ok(scan.status < 200 || scan.status >= 300, `and its photo: not a 2xx (${scan.status})`);
});

test('2a.cards.pair.delete-then-update: after a card is deleted, a copy more on it and a second delete find no card', async (t) => {
	const server = await startServer(t);
	const id = (await addCard(server, (await printing('m11', '146')).scryfall_id)).card.card_id;
	assert.equal((await del(server, id)).status, 200);

	const changed = await put(server, id, { count_change: 1 });
	const again = await del(server, id);

	// Phase 5, REST API: a DELETE answers 404 if absent; what the update answers is an error, its status
	// not stated (shared/api.ts, ErrorResponse).
	assert.ok(changed.status < 200 || changed.status >= 300, `the copy more: not a 2xx (${changed.status})`);
	assert.deepEqual(Object.keys(changed.body).sort(), ['error', 'status'], 'the ErrorResponse shape');
	assert.deepEqual([typeof changed.body.error, changed.body.status], ['string', changed.status]);
	assert.equal(again.status, 404, 'the second delete');
	assert.deepEqual(rows(server), [], 'no card made again');
});
