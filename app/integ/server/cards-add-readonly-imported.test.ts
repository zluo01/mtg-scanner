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
const add = (server: Server, scryfallId: string, jpeg: Uint8Array<ArrayBuffer>) =>
	request(server, `/api/cards?card_id=${randomUUID()}&scryfall_id=${scryfallId}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

const scans = (server: Server) => path.join(server.dataDir, 'scans');

/** An imported card without a photo, two copies, added in January; then the photo folder made read-only. */
async function importedAndReadOnly(server: Server) {
	await importCards(
		server,
		'Count,Name,Edition,Collector Number,Last Modified\n2,Inferno Titan,m11,146,2026-01-02 10:00:00.000000\n',
	);
	fs.chmodSync(scans(server), 0o555);
	return rows(server)[0]!;
}

test('2a.cards.add.ro-fold-imported: a scan of an imported card whose photo cannot be written answers 500; count, added date and photo flag unchanged', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const imported = await importedAndReadOnly(server);

	const reply = await add(server, titan.scryfall_id, fs.readFileSync(photo('single-m11-146.jpg')));

	assert.equal(reply.status, 500);
	assert.deepEqual(rows(server), [imported], 'count and added date unchanged');
	const card = await request(server, `/api/cards/${imported.card_id}`);
	assert.equal(card.body.card.has_photo, false, 'still no photo');
	assert.deepEqual(photos(server), []);
});

test('2a.cards.add.ro-then-writable: once the folder is writable again, the scan folds and the imported card gains the photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const imported = await importedAndReadOnly(server);
	const failed = await add(server, titan.scryfall_id, fs.readFileSync(photo('single-zen-21.jpg')));
	assert.equal(failed.status, 500, 'the state: add.ro-fold-imported');
	fs.chmodSync(scans(server), 0o755);
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));

	const reply = await add(server, titan.scryfall_id, jpeg);

	assert.equal(reply.status, 201);
	assert.deepEqual(
		[reply.body.merged, reply.body.card.card_id, reply.body.card.count, reply.body.card.has_photo],
		[true, imported.card_id, 3, true],
	);
	assert.deepEqual(photos(server), [`${imported.card_id}.jpg`]);
	assert.ok(
		fs.readFileSync(path.join(scans(server), `${imported.card_id}.jpg`)).equals(jpeg),
		'the scan’s photo',
	);
});
