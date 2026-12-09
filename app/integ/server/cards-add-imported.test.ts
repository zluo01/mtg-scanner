import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	importCards,
	photo,
	photos,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

/** POST /api/cards as the review's Add sends it: a new card id, the printing, foil, the photo. */
const add = (
	server: Server,
	scryfallId: string,
	foil: 0 | 1,
	jpeg: Uint8Array<ArrayBuffer>,
	cardId = randomUUID(),
) =>
	request(server, `/api/cards?card_id=${cardId}&scryfall_id=${scryfallId}&foil=${foil}`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

/** Two imported copies of Inferno Titan, not foil, added in January: a card without a photo. */
const IMPORT =
	'Count,Name,Edition,Collector Number,Foil,Last Modified\n2,Inferno Titan,m11,146,,2026-01-02 10:00:00.000000\n';

test('2a.cards.add.imported-no-photo: a scan folds into the imported card, which gains the photo; a second scan only adds a copy', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	await importCards(server, IMPORT);
	const [imported] = rows(server);
	const firstPhoto = fs.readFileSync(photo('single-m11-146.jpg'));
	const file = path.join(server.dataDir, 'scans', `${imported!.card_id}.jpg`);
	const sent = new Date().toISOString();

	const first = await add(server, titan.scryfall_id, 0, firstPhoto);

	assert.equal(first.status, 201);
	assert.deepEqual(
		[first.body.merged, first.body.card.card_id, first.body.card.count, first.body.card.has_photo],
		[true, imported!.card_id, 3, true],
		'folded into the imported card, a copy more, with a photo',
	);
	assert.ok(rows(server)[0]!.created_at >= sent, 'its added date is the scan’s');
	assert.deepEqual(photos(server), [`${imported!.card_id}.jpg`], 'the photo under the card’s own id');
	assert.ok(fs.readFileSync(file).equals(firstPhoto), 'the scan’s photo');

	const second = await add(server, titan.scryfall_id, 0, fs.readFileSync(photo('single-zen-21.jpg')));

	assert.equal(second.status, 201);
	assert.deepEqual(
		[second.body.merged, second.body.card.card_id, second.body.card.count],
		[true, imported!.card_id, 4],
	);
	assert.deepEqual(photos(server), [`${imported!.card_id}.jpg`]);
	assert.ok(fs.readFileSync(file).equals(firstPhoto), 'the photo stays the first one');
});

test('2a.cards.add.imported-other-foil: a foil scan of a printing imported not foil is a new card with the photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	await importCards(server, IMPORT);
	const [imported] = rows(server);
	const id = randomUUID();
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));

	const reply = await add(server, titan.scryfall_id, 1, jpeg, id);

	assert.equal(reply.status, 201);
	assert.deepEqual(
		[
			reply.body.merged,
			reply.body.card.card_id,
			reply.body.card.foil,
			reply.body.card.count,
			reply.body.card.has_photo,
		],
		[false, id, true, 1, true],
		'a new foil card with a photo',
	);
	assert.deepEqual(
		rows(server).find((r) => r.card_id === imported!.card_id),
		imported,
		'the imported card unchanged',
	);
	assert.equal(rows(server).length, 2);
	assert.deepEqual(photos(server), [`${id}.jpg`]);
	assert.ok(
		fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(jpeg),
		'the scan’s photo',
	);
});
