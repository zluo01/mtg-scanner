import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	addCard,
	importCards,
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

/** The photo folder made read-only. */
const readOnlyScans = (server: Server) => fs.chmodSync(path.join(server.dataDir, 'scans'), 0o555);

test('2a.cards.update.ro-plain: with the photo folder read-only, an edit that folds nothing answers 200 and touches no file', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = (await addCard(server, titan.scryfall_id)).card.card_id;
	readOnlyScans(server);
	const { photos } = snapshot(server);

	// library.ts: a photo is moved only when a change folds.
	const more = await put(server, id, { count_change: 1 });
	const renamed = await put(server, id, { name: 'Renamed' });

	assert.deepEqual([more.status, more.body.card?.count], [200, 2]);
	assert.deepEqual([renamed.status, renamed.body.card?.name], [200, 'Renamed']);
	assert.deepEqual(snapshot(server).photos, photos, 'the photo as it was');
	// The name back to its printing's, which the end of the route checks the card against.
	assert.equal((await put(server, id, { name: titan.name })).status, 200);
});

test('2a.cards.update.ro-fold-none-into-photo: with the photo folder read-only, an imported card given the printing of a scanned card folds into it: 200, the copies added, the photo kept', async (t) => {
	const server = await startServer(t);
	const azusa = await printing('neo', '172');
	const scanned = (await addCard(server, azusa.scryfall_id, { photo: 'single-neo-172.jpg' })).card.card_id;
	await importCards(server, 'Count,Name,Edition,Collector Number\n2,Kor Outfitter,zen,21\n');
	const imported = rows(server).find((r) => r.card_id !== scanned)!.card_id;
	readOnlyScans(server);
	const { photos } = snapshot(server);

	const reply = await put(server, imported, { scryfall_id: azusa.scryfall_id });

	// Phase 5, one row per printing + foil: the change folds into the card already held; there is no
	// photo to move.
	assert.equal(reply.status, 200);
	const { card } = reply.body;
	assert.deepEqual([card.card_id, card.count, card.has_photo], [scanned, 3, true]);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[scanned, 3]],
	);
	assert.deepEqual(snapshot(server).photos, photos, 'the photo as it was');
});
