import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	addCard,
	importCards,
	library,
	photo,
	printing,
	request,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

/** POST /api/cards as the review's Add sends it, with a photo. */
const add = (server: Server, cardId: string, scryfallId: string, jpeg: Uint8Array<ArrayBuffer>) =>
	request(server, `/api/cards?card_id=${cardId}&scryfall_id=${scryfallId}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

test('2a.process.start.scans-absent: started on a library whose scans/ is gone, the server makes scans/ again, lists the cards with has_photo false, and adds a scan with its photo', async (t) => {
	const [titan, kor, azusa] = await Promise.all([
		printing('m11', '146'),
		printing('zen', '21'),
		printing('neo', '172'),
	]);
	// Inferno Titan scanned (a photo), Kor Outfitter foil imported (none); then the photo folder lost.
	const first = await startServer(t);
	await addCard(first, titan.scryfall_id, { cardId: 'titan' });
	await importCards(first, 'Count,Name,Edition,Collector Number,Foil\n1,Kor Outfitter,zen,21,foil\n');
	await first.stop();
	const scans = path.join(first.dataDir, 'scans');
	fs.rmSync(scans, { recursive: true });

	const server = await startServer(t, { dataDir: first.dataDir });

	// README.md, Provision the data directory: scans/ is created as you scan, the server creates the rest.
	assert.ok(fs.statSync(scans).isDirectory(), 'scans/ made again');
	// shared/api.ts, CardEntry.has_photo: whether a scan photo exists.
	assert.deepEqual(
		(await library(server)).map((c) => [c.name, c.foil, c.has_photo]).sort(),
		[
			[titan.name, false, false],
			[kor.name, true, false],
		].sort(),
	);
	const jpeg = fs.readFileSync(photo('single-neo-172.jpg'));
	const added = await add(server, 'azusa', azusa.scryfall_id, jpeg);
	assert.deepEqual(
		[added.status, added.body.card?.card_id, added.body.card?.has_photo],
		[201, 'azusa', true],
	);
	assert.ok(fs.readFileSync(path.join(scans, 'azusa.jpg')).equals(jpeg), 'its photo, as sent');
});

test('2a.process.start.scans-read-only: started with its photo folder read-only, the server runs, takes a count change, and answers a scan of a new card with 500, storing no row and no photo', async (t) => {
	const [titan, kor] = await Promise.all([printing('m11', '146'), printing('zen', '21')]);
	const first = await startServer(t);
	await addCard(first, titan.scryfall_id, { cardId: 'titan' });
	await first.stop();
	// The photo folder read-only from the start (a full disk or a read-only mount has the same effect).
	fs.chmodSync(path.join(first.dataDir, 'scans'), 0o555);

	const server = await startServer(t, { dataDir: first.dataDir });

	const more = await request(server, '/api/cards/titan', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ count_change: 1 }),
	});
	assert.deepEqual([more.status, more.body.card?.count], [200, 2], 'a count change works');
	// docs/overview.md, Data storage: the photo is saved before the row is added, so a save that fails
	// stores nothing.
	const before = snapshot(server);
	const scan = await add(server, 'kor', kor.scryfall_id, fs.readFileSync(photo('single-zen-21.jpg')));
	assert.equal(scan.status, 500);
	assert.deepEqual([typeof scan.body.error, scan.body.status], ['string', 500], 'the JSON error shape');
	assert.deepEqual(snapshot(server), before, 'no row and no photo');
});
