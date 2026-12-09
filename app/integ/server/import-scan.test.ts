import assert from 'node:assert/strict';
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

// An import that lands on a card already held folds into it (shared/api.ts, CardEntry; README.md,
// "imports add to what is there"; Phase 5, one row per printing + foil): the card keeps its id and its
// photo, and an import writes no photo.

/** POST /api/import with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string, mode: 'set' | 'add') {
	return request(server, `/api/import?mode=${mode}`, {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';
const row = (server: Server, id: string) => rows(server).find((r) => r.card_id === id);

test('2a.import.scan.fold-into-scanned-set: set mode folds a row into the scanned card (its id and photo kept), and a row of the other foil and a new one become cards of their own', async (t) => {
	const server = await startServer(t);
	const [kor, wings, titan] = await Promise.all([
		printing('zen', '21'),
		printing('me2', '199'),
		printing('m11', '146'),
	]);
	await addCard(server, kor.scryfall_id, { cardId: 'scan-zen-21', photo: 'single-zen-21.jpg' });
	await addCard(server, wings.scryfall_id, { cardId: 'scan-me2-foil', foil: true });
	const before = snapshot(server);

	const reply = await post(
		server,
		`${HEAD}3,Kor Outfitter,zen,21,\n1,Wings of Aesthir,me2,199,\n1,Inferno Titan,m11,146,\n`,
		'set',
	);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 3, added: 2, updated: 1, unmatched: 0, unmatched_names: [] });
	const after = snapshot(server);
	const zen = row(server, 'scan-zen-21');
	assert.deepEqual([zen?.scryfall_id, zen?.count], [kor.scryfall_id, 3], 'the scanned card, count 3');
	assert.deepEqual(
		row(server, 'scan-me2-foil'),
		before.rows.find((r) => r.card_id === 'scan-me2-foil'),
		'the foil card untouched',
	);
	assert.deepEqual(
		after.rows
			.filter((r) => !r.card_id.startsWith('scan-'))
			.map((r) => [r.scryfall_id, r.foil, r.count])
			.sort(),
		[
			[wings.scryfall_id, 0, 1],
			[titan.scryfall_id, 0, 1],
		].sort(),
		'two new cards: me2 199 not foil beside the foil one, and m11 146',
	);
	assert.deepEqual(after.photos, before.photos, 'the photos as they were');
});

test('2a.import.scan.fold-into-scanned-add: add mode onto a scanned card adds the copies; the card keeps its id and its photo', async (t) => {
	const server = await startServer(t);
	const kor = await printing('zen', '21');
	await addCard(server, kor.scryfall_id, { cardId: 'scan-zen-21', photo: 'single-zen-21.jpg' });
	await importCards(server, `${HEAD}3,Kor Outfitter,zen,21,\n`); // x3
	const before = snapshot(server);

	const reply = await post(server, `${HEAD}2,Kor Outfitter,zen,21,\n`, 'add');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 1, added: 0, updated: 1, unmatched: 0, unmatched_names: [] });
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.scryfall_id, r.count]),
		[['scan-zen-21', kor.scryfall_id, 5]],
	);
	assert.deepEqual(snapshot(server).photos, before.photos, 'the photo as it was');
});

test('2a.import.scan.set-lowers-scanned: set mode lowering a scanned card sets its count; created_at and the photo stay', async (t) => {
	const server = await startServer(t);
	const kor = await printing('zen', '21');
	await addCard(server, kor.scryfall_id, { cardId: 'scan-zen-21', photo: 'single-zen-21.jpg' });
	await importCards(server, `${HEAD}5,Kor Outfitter,zen,21,\n`); // x5
	const before = snapshot(server);

	const reply = await post(server, `${HEAD}1,Kor Outfitter,zen,21,\n`, 'set');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 1, added: 0, updated: 1, unmatched: 0, unmatched_names: [] });
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count, r.created_at]),
		[['scan-zen-21', 1, before.rows[0]!.created_at]],
		'count 1, the added date as it was',
	);
	assert.deepEqual(snapshot(server).photos, before.photos, 'the photo as it was');
});

test('2a.import.scan.foil-row-meets-scanned-foil: an etched row lands on the scanned foil card, not on the card that is not foil', async (t) => {
	const server = await startServer(t);
	const wings = await printing('me2', '199');
	await addCard(server, wings.scryfall_id, { cardId: 'scan-me2-foil', foil: true });
	await importCards(server, `${HEAD}1,Wings of Aesthir,me2,199,\n`);
	const before = snapshot(server);
	const plain = before.rows.find((r) => r.card_id !== 'scan-me2-foil')!;

	const reply = await post(server, `${HEAD}1,Wings of Aesthir,me2,199,etched\n`, 'add');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 1, added: 0, updated: 1, unmatched: 0, unmatched_names: [] });
	assert.deepEqual(
		[row(server, 'scan-me2-foil')?.foil, row(server, 'scan-me2-foil')?.count],
		[1, 2],
		'the foil card, x2',
	);
	assert.deepEqual(row(server, plain.card_id), plain, 'the card that is not foil untouched');
	assert.deepEqual(snapshot(server).photos, before.photos, 'the photo as it was');
});
