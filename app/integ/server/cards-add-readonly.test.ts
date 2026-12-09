import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	addCard,
	photo,
	photos,
	printing,
	request,
	rows,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

/** POST /api/cards as the review's Add sends it: a new card id, the printing, foil, the photo. */
const add = (server: Server, scryfallId: string, jpeg: Uint8Array<ArrayBuffer>) =>
	request(server, `/api/cards?card_id=${randomUUID()}&scryfall_id=${scryfallId}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

/** The photo folder made read-only (a full disk or a read-only mount has the same effect). */
const readOnlyScans = (server: Server) => fs.chmodSync(path.join(server.dataDir, 'scans'), 0o555);

test('2a.cards.add.ro-new-printing: a scan of a new card whose photo cannot be written answers 500 and stores nothing', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	readOnlyScans(server);
	const before = snapshot(server);

	const reply = await add(server, titan.scryfall_id, fs.readFileSync(photo('single-m11-146.jpg')));

	assert.equal(reply.status, 500);
	assert.deepEqual([typeof reply.body.error, reply.body.status], ['string', 500], 'the JSON error shape');
	assert.deepEqual(snapshot(server), before, 'no row and no photo');
});

test('2a.cards.add.ro-fold-with-photo: with the photo folder read-only, a scan of a card that has a photo still adds the copy', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const owner = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card;
	readOnlyScans(server);

	const reply = await add(server, titan.scryfall_id, fs.readFileSync(photo('single-zen-21.jpg')));

	// docs/overview.md, Data storage: a card that already has a photo keeps it and only gains the copy.
	assert.equal(reply.status, 201);
	assert.deepEqual(
		[reply.body.merged, reply.body.card.card_id, reply.body.card.count, reply.body.card.has_photo],
		[true, owner.card_id, 2, true],
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[owner.card_id, 2]],
	);
	assert.deepEqual(photos(server), [`${owner.card_id}.jpg`]);
	assert.ok(
		fs
			.readFileSync(path.join(server.dataDir, 'scans', `${owner.card_id}.jpg`))
			.equals(fs.readFileSync(photo('single-m11-146.jpg'))),
		'its own photo',
	);
});
