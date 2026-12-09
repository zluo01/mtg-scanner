import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	addCard,
	library,
	photo,
	photos,
	printing,
	request,
	rows,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

test('2a.cards.update.concurrent-cross-flip: two cards of one printing, each flipped onto the other at once, keep one row per printing + foil, every copy, and each card left its own photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	for (let run = 0; run < 10; run++) {
		const plain = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card.card_id;
		const foil = (await addCard(server, titan.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' })).card
			.card_id;
		const scanned: Record<string, string> = { [plain]: 'single-m11-146.jpg', [foil]: 'single-zen-21.jpg' };

		await Promise.all([put(server, plain, { foil: true }), put(server, foil, { foil: false })]);

		// Phase 5, one row per printing + foil.
		const held = rows(server);
		assert.equal(
			new Set(held.map((r) => r.foil)).size,
			held.length,
			`run ${run}: one row per printing + foil`,
		);
		assert.equal(
			held.reduce((n, r) => n + r.count, 0),
			2,
			`run ${run}: no copy lost`,
		);
		assert.ok(
			(await library(server)).every((c) => c.has_photo),
			`run ${run}: no photo lost`,
		);
		assert.deepEqual(
			photos(server),
			held.map((r) => `${r.card_id}.jpg`).sort(),
			`run ${run}: and none without a card`,
		);
		// Phase 5: the survivor inherits the folded row's photo only if it had none. Both had one.
		for (const r of held) {
			assert.ok(
				fs
					.readFileSync(path.join(server.dataDir, 'scans', `${r.card_id}.jpg`))
					.equals(fs.readFileSync(photo(scanned[r.card_id]!))),
				`run ${run}: the card left keeps its own photo`,
			);
		}
		// Back to the state: the printing not in the library.
		for (const r of held) await request(server, `/api/cards/${r.card_id}`, { method: 'DELETE' });
	}
});

test('2a.cards.update.same-request-twice: a copy more sent twice adds two copies; a foil flip that folded the card away, sent again, finds no card', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const plain = (await addCard(server, titan.scryfall_id)).card.card_id;

	// Phase 6, open decision 12: the change is one copy more than the server holds, each time.
	for (const count of [2, 3]) {
		const reply = await put(server, plain, { count_change: 1 });
		assert.deepEqual([reply.status, reply.body.card?.count], [200, count]);
	}

	const foil = (await addCard(server, titan.scryfall_id, { foil: true })).card.card_id;
	const first = await put(server, foil, { foil: false });
	assert.deepEqual(
		[first.status, first.body.card?.card_id, first.body.card?.count],
		[200, plain, 4],
		'folded',
	);
	const before = snapshot(server);

	const again = await put(server, foil, { foil: false });

	// shared/api.ts, ErrorResponse; which status is not stated.
	assert.ok(again.status < 200 || again.status >= 300, `not a 2xx (${again.status})`);
	assert.deepEqual(Object.keys(again.body).sort(), ['error', 'status'], 'the ErrorResponse shape');
	assert.deepEqual([typeof again.body.error, again.body.status], ['string', again.status]);
	assert.deepEqual(snapshot(server), before, 'nothing changed');
});
