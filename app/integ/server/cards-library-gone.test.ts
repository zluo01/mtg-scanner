import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import {
	addCard,
	indexOf,
	newDataDir,
	photo,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

const ATTRIBUTES = [
	'artist',
	'type_line',
	'rarity',
	'set_name',
	'colors',
	'mana_value',
	'released_at',
	'face_names',
];

/** A printing id the index does not hold, as one an index refresh dropped. */
const GONE = 'ffffffff-0000-4000-8000-000000000001';

/**
 * A library holding m11 146, and two cards of a printing the index does not hold (one foil, one
 * with a photo), written into the database while the server was stopped.
 */
async function withGonePrinting(t: TestContext): Promise<Server> {
	const first = await startServer(t);
	await addCard(first, (await printing('m11', '146')).scryfall_id, { cardId: 'held-titan' });
	await first.stop();
	const db = new DatabaseSync(path.join(first.dataDir, 'cards.db'));
	const add = db.prepare(
		'INSERT INTO cards (card_id, scryfall_id, name, set_code, collector_number, foil, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
	);
	const at = '2026-03-01T10:00:00.000Z';
	add.run('gone-plain', GONE, 'Gone Outfitter', 'zen', '999', 0, 1, at, at);
	add.run('gone-foil', GONE, 'Gone Outfitter', 'zen', '999', 1, 2, at, at);
	db.close();
	fs.copyFileSync(photo('single-zen-21.jpg'), path.join(first.dataDir, 'scans', 'gone-plain.jpg'));
	return startServer(t, { dataDir: first.dataDir });
}

test('2a.cards.library.printing-not-in-index: cards whose printing the index does not hold are listed, every printing attribute null', async (t) => {
	const server = await withGonePrinting(t);
	assert.equal((await indexOf()).byId.has(GONE), false, 'the state: the index does not hold the printing');

	const reply = await request(server, '/api/library');

	assert.equal(reply.status, 200);
	const cards: Record<string, unknown>[] = reply.body.cards;
	assert.deepEqual(
		cards.map((c) => c.card_id).sort(),
		['gone-foil', 'gone-plain', 'held-titan'],
		'all listed',
	);
	// shared/api.ts, CardEntry: the attributes "are all null when the index no longer holds the printing".
	for (const card of cards.filter((c) => c.scryfall_id === GONE)) {
		for (const a of ATTRIBUTES) assert.equal(card[a], null, `${card.card_id}: ${a}`);
	}
});

/**
 * A data directory holding a library as a version from before the rules left it: the table alone (no
 * one-row-per-printing index, no triggers); zen 21 on two rows, which the start folds; and four rows
 * without a printing, two of them with the same name and foil, one with a photo.
 */
function libraryBeforeTheRules(kor: { scryfall_id: string; name: string }): string {
	const dir = newDataDir();
	const db = new DatabaseSync(path.join(dir, 'cards.db'));
	db.exec(`CREATE TABLE cards (
		card_id TEXT PRIMARY KEY, scryfall_id TEXT, name TEXT NOT NULL, set_code TEXT, collector_number TEXT,
		foil INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
	)`);
	const add = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)');
	const row = (
		id: string,
		printingId: string | null,
		name: string,
		set: string | null,
		n: string | null,
		foil: number,
		day: number,
	) =>
		add.run(
			id,
			printingId,
			name,
			set,
			n,
			foil,
			`2020-01-0${day}T00:00:00.000Z`,
			`2020-01-0${day}T00:00:00.000Z`,
		);
	row('none-scan', null, 'Unknown', null, null, 0, 1);
	row('none-scan-2', null, 'Unknown', null, null, 0, 2);
	row('none-foil', null, 'Unknown', null, null, 1, 3);
	row('none-import', null, 'Ghost', 'zzz', '1', 0, 4);
	row('old-dup-a', kor.scryfall_id, kor.name, 'zen', '21', 0, 5);
	row('old-dup-b', kor.scryfall_id, kor.name, 'zen', '21', 0, 6);
	db.close();
	fs.mkdirSync(path.join(dir, 'scans'));
	fs.copyFileSync(photo('empty.jpg'), path.join(dir, 'scans', 'none-scan.jpg'));
	return dir;
}

const WITHOUT_PRINTING = ['none-foil', 'none-import', 'none-scan', 'none-scan-2'];

test('2a.cards.library.row-without-printing: a database from before the rules is opened with its rows without a printing kept, and the library lists them', async (t) => {
	const kor = await printing('zen', '21');
	const server = await startServer(t, { dataDir: libraryBeforeTheRules(kor) });
	assert.deepEqual(
		rows(server)
			.filter((r) => r.scryfall_id === kor.scryfall_id)
			.map((r) => r.card_id),
		['old-dup-a'],
		'the state: the start folded the two zen 21 rows',
	);

	const reply = await request(server, '/api/library');

	// Phase 6, open decision 11: such rows are kept and never folded together; nothing is removed when
	// the database is opened.
	assert.equal(reply.status, 200);
	assert.deepEqual(
		reply.body.cards
			.filter((c: { scryfall_id: string | null }) => c.scryfall_id === null)
			.map((c: { card_id: string }) => c.card_id)
			.sort(),
		WITHOUT_PRINTING,
		'listed',
	);
	assert.deepEqual(
		rows(server)
			.filter((r) => r.scryfall_id === null)
			.map((r) => [r.card_id, r.count]),
		WITHOUT_PRINTING.map((id) => [id, 1]),
		'kept in the database as they were',
	);
});
