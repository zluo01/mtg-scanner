import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, printing, request, rows, type Server, snapshot, startServer } from '../harness/server.ts';

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

/** A row without the fields an edit may move: its count and its updated_at. */
const rest = ({ count, updated_at, ...others }: ReturnType<typeof rows>[number]) => others;

test('2a.cards.update.count: a copy more and a copy fewer move the count by one from what the server holds and change nothing else; a whole count changes nothing', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = (await addCard(server, titan.scryfall_id)).card.card_id;
	await addCard(server, titan.scryfall_id); // a second scan: x2
	const before = snapshot(server);

	// Phase 6, open decision 12, and shared/api.ts, UpdateCardRequest.count_change: one copy more (1)
	// or one fewer (-1) than the server holds.
	const more = await put(server, id, { count_change: 1 });
	assert.deepEqual([more.status, more.body.card?.count], [200, 3], 'one more than x2');
	const fewer = await put(server, id, { count_change: -1 });
	assert.deepEqual([fewer.status, fewer.body.card?.count], [200, 2], 'one fewer than x3');
	const after = snapshot(server);
	assert.deepEqual(after.rows.map(rest), before.rows.map(rest), 'nothing else in the row changed');
	assert.deepEqual(after.photos, before.photos, 'nor the photo');

	// The count is never sent whole: a total, as a screen from before the change sent it, is not part
	// of the request and leaves the copies alone. What it is answered is not stated.
	await put(server, id, { count: 7 });

	assert.deepEqual(snapshot(server), after, 'nothing changed');
});

test('2a.cards.update.foil: foil true and false are stored; a foil that is not a boolean is refused and nothing changes', async (t) => {
	const server = await startServer(t);
	const id = (await addCard(server, (await printing('zen', '21')).scryfall_id)).card.card_id;

	for (const foil of [true, false]) {
		const reply = await put(server, id, { foil });

		assert.deepEqual([reply.status, reply.body.card?.foil], [200, foil]);
		assert.equal(rows(server)[0]!.foil, foil ? 1 : 0, `foil ${foil} stored`);
	}

	const before = snapshot(server);
	// shared/api.ts, UpdateCardRequest.foil: a boolean.
	for (const foil of ['true', 1, 0, null, 'false']) {
		const reply = await put(server, id, { foil });

		const what = JSON.stringify(foil);
		// Refused as the sender's mistake, a 4xx; which one is not stated.
		assert.ok(reply.status >= 400 && reply.status < 500, `${what}: refused with a 4xx, not ${reply.status}`);
		assert.deepEqual(snapshot(server), before, `${what}: nothing changed`);
	}
});
