import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, printing, type Reply, request, rows, snapshot, startServer } from '../harness/server.ts';

/** An error from /api/* (app/shared/api.ts, ErrorResponse): not a 2xx, `{ error, status }` with the reply's status. */
function assertError(reply: Reply, what: string) {
	assert.ok(reply.status < 200 || reply.status >= 300, `${what}: not a 2xx (${reply.status})`);
	assert.deepEqual(Object.keys(reply.body).sort(), ['error', 'status'], `${what}: the ErrorResponse shape`);
	assert.deepEqual([typeof reply.body.error, reply.body.status], ['string', reply.status], what);
}

test('2a.cards.get.folded-away: the id of a card folded into another is gone: GET and PUT answer an error, DELETE answers 404; the survivor holds the copies', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const gone = (await addCard(server, titan.scryfall_id)).card.card_id;
	const survivor = (await addCard(server, titan.scryfall_id, { foil: true })).card.card_id;
	// The state: a foil flip folds the first card into the foil one (Phase 5, "folds into it").
	const fold = await request(server, `/api/cards/${gone}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ foil: true }),
	});
	assert.equal(fold.status, 200);
	const before = snapshot(server);

	const got = await request(server, `/api/cards/${gone}`);
	const changed = await request(server, `/api/cards/${gone}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ count_change: 1 }),
	});
	const deleted = await request(server, `/api/cards/${gone}`, { method: 'DELETE' });

	// Which status the GET and the PUT answer is not stated; the DELETE's is (Phase 5, REST API:
	// "404 if absent").
	assertError(got, 'GET');
	assertError(changed, 'PUT');
	assertError(deleted, 'DELETE');
	assert.equal(deleted.status, 404, 'DELETE: 404 if absent');
	assert.deepEqual(snapshot(server), before, 'nothing changed');
	const held = await request(server, `/api/cards/${survivor}`);
	assert.deepEqual([held.status, held.body.card.count], [200, 2], 'the survivor holds the copies');
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[survivor, 2]],
	);
});
