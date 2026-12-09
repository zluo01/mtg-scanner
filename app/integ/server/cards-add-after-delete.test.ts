import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { addCard, photo, photos, printing, request, rows, startServer } from '../harness/server.ts';

// A scan of a printing whose card has a photo writes nothing, so it finds that card and adds the
// copy with nothing asynchronous in between, and a delete removes the row before its own first await:
// the two requests meet only one after the other, in either order, whichever the server takes first.
// This is the order with the delete first. The other, the scan folding into the card and the delete
// then taking it with every copy, is what 2a.cards.delete.many-copies does.
test('2a.cards.add.concurrent-with-delete-of-holder-with-photo: a scan of a printing whose card with a photo was just deleted is a new card with its own photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const holder = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card.card_id;
	const id = randomUUID();
	const jpeg = fs.readFileSync(photo('single-zen-21.jpg'));

	const deleted = await request(server, `/api/cards/${holder}`, { method: 'DELETE' });
	const added = await request(server, `/api/cards?card_id=${id}&scryfall_id=${titan.scryfall_id}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

	// As if the delete ran first (Phase 5: the upsert is atomic whatever else is writing): the card
	// and its photo are gone, and the scan is a new card with its own photo.
	assert.equal(deleted.status, 200);
	assert.equal(added.status, 201);
	assert.deepEqual(
		[added.body.merged, added.body.card.card_id, added.body.card.has_photo],
		[false, id, true],
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[id, 1]],
	);
	assert.deepEqual(photos(server), [`${id}.jpg`], 'the deleted card’s photo gone, the new card’s stored');
	assert.ok(fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(jpeg), 'its own photo');
});
