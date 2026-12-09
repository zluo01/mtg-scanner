import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { newDataDir, photo, printing, request, rows, type Server, startServer } from '../harness/server.ts';

// A database written before the rules may hold rows without a printing: they are kept and never folded
// together (Phase 6, open decision 11). An import skips and lists a row the index does not know
// (README.md, Using the app), and a row that lands on a card already held folds into it (shared/api.ts,
// CardEntry; README.md, "imports add to what is there").

/**
 * A data directory holding a library as a version from before the rules left it: the table alone (no
 * one-row-per-printing index, no triggers); zen 21 on two rows; m11 146; and two rows without a
 * printing: a scan that matched nothing ("Unknown", with its photo) and an import row the index did
 * not know.
 */
async function oldLibrary(): Promise<string> {
	const [kor, titan] = await Promise.all([printing('zen', '21'), printing('m11', '146')]);
	const dir = newDataDir();
	const db = new DatabaseSync(path.join(dir, 'cards.db'));
	db.exec(`CREATE TABLE cards (
		card_id TEXT PRIMARY KEY, scryfall_id TEXT, name TEXT NOT NULL, set_code TEXT, collector_number TEXT,
		foil INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
	)`);
	const add = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)');
	const row = (
		id: string,
		printingId: string | null,
		name: string,
		set: string | null,
		n: string | null,
		day: number,
	) =>
		add.run(id, printingId, name, set, n, `2020-01-0${day}T00:00:00.000Z`, `2020-01-0${day}T00:00:00.000Z`);
	row('old-unknown', null, 'Unknown', null, null, 1);
	row('old-ghost', null, 'Ghost', 'zzz', '1', 2);
	row('old-dup-a', kor.scryfall_id, kor.name, 'zen', '21', 3);
	row('old-dup-b', kor.scryfall_id, kor.name, 'zen', '21', 4);
	row('old-m11', titan.scryfall_id, titan.name, 'm11', '146', 5);
	db.close();
	fs.mkdirSync(path.join(dir, 'scans'));
	fs.copyFileSync(photo('empty.jpg'), path.join(dir, 'scans', 'old-unknown.jpg'));
	return dir;
}

/** POST /api/import with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string, mode: 'set' | 'add') {
	return request(server, `/api/import?mode=${mode}`, {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const withoutPrinting = (server: Server) => rows(server).filter((r) => r.scryfall_id === null);

test('2a.import.old.reimport-own-export: the Moxfield export of a library from before the rules, imported back in either mode, skips and lists the rows without a printing and folds nothing into or out of them', async (t) => {
	const server = await startServer(t, { dataDir: await oldLibrary() });
	const exported = await request(server, '/api/export?format=moxfield');
	assert.equal(exported.status, 200);
	const before = withoutPrinting(server);
	assert.equal(before.length, 2, 'two rows without a printing');
	const held = rows(server).length;

	for (const mode of ['set', 'add'] as const) {
		const reply = await post(server, exported.body, mode);

		assert.equal(reply.status, 200);
		assert.equal(reply.body.unmatched, 2, `${mode}: the two rows without a printing are skipped`);
		assert.deepEqual([...reply.body.unmatched_names].sort(), ['Ghost', 'Unknown'], `${mode}: and listed`);
		assert.deepEqual(withoutPrinting(server), before, `${mode}: nothing folded into them`);
		assert.equal(rows(server).length, held, `${mode}: nor out of them, and no row added`);
	}
});

test('2a.import.old.known-row-folds-into-survivor: after the start-up fold, a row of the folded printing lands on the survivor; the rows without a printing are untouched', async (t) => {
	const kor = await printing('zen', '21');
	const server = await startServer(t, { dataDir: await oldLibrary() });
	const before = rows(server);
	assert.deepEqual(
		before.filter((r) => r.scryfall_id === kor.scryfall_id).map((r) => [r.card_id, r.count]),
		[['old-dup-a', 2]],
		'the start folded the two zen 21 rows into the oldest',
	);
	const untouched = withoutPrinting(server);

	const reply = await post(
		server,
		'Count,Name,Edition,Collector Number,Foil\n1,Kor Outfitter,zen,21,\n',
		'add',
	);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 1, added: 0, updated: 1, unmatched: 0, unmatched_names: [] });
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		before.map((r) => [r.card_id, r.card_id === 'old-dup-a' ? 3 : r.count]),
		'old-dup-a, one copy more; no row added',
	);
	assert.deepEqual(withoutPrinting(server), untouched, 'the rows without a printing untouched');
});
