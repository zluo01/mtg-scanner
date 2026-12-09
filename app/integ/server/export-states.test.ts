import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
	addCard,
	generatedIndex,
	importCards,
	newDataDir,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

// GET /api/export in the states a library can be in: scanned cards with photos, cards whose printing an
// index refresh dropped, rows from before every card had a printing. Every card is exported (Phase 5,
// REST API: the CSV of the library).

/**
 * The records of a CSV file, read strictly by RFC 4180: a field is quoted, a quote inside it doubled,
 * or holds no comma, quote or line break. Anything else fails.
 */
function records(text: string): string[][] {
	const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/y;
	const out: string[][] = [];
	let record: string[] = [];
	while (field.lastIndex < text.length) {
		const at = field.lastIndex;
		const m = field.exec(text);
		if (!m) throw new Error(`not RFC 4180 at ${at}: ${JSON.stringify(text.slice(at, at + 60))}`);
		record.push(m[1] === undefined ? m[2]! : m[1].replaceAll('""', '"'));
		if (m[3] !== ',') {
			out.push(record);
			record = [];
		}
	}
	return out;
}

/** An export of the library, its records as objects keyed by the header's columns. */
async function exported(server: Server, format: 'full' | 'moxfield' | null) {
	const reply = await request(server, format ? `/api/export?format=${format}` : '/api/export');
	assert.equal(reply.status, 200, `export ${format}`);
	const [columns = [], ...rest] = records(reply.body);
	return {
		columns,
		lines: rest.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))) as Record<string, string>[],
	};
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';

test('2a.export.with-scans: scanned cards and imported ones are each exported under their own card id; the file holds no photo', async (t) => {
	const server = await startServer(t);
	const kor = await printing('zen', '21');
	const wings = await printing('me2', '199');
	await addCard(server, kor.scryfall_id, { cardId: 'scan-zen-21', photo: 'single-zen-21.jpg' });
	await addCard(server, wings.scryfall_id, { cardId: 'scan-me2-foil', foil: true });
	await importCards(server, `${HEAD}2,Inferno Titan,m11,146,\n1,Wings of Aesthir,me2,199,\n`);
	const stored = rows(server);

	const { columns, lines } = await exported(server, null);

	assert.deepEqual(
		lines.map((l) => [l.card_id, l.scryfall_id, l.foil]).sort(),
		stored.map((r) => [r.card_id, r.scryfall_id, r.foil ? 'true' : 'false']).sort(),
		'every card once, under its own id',
	);
	assert.deepEqual(
		columns.filter((c) => /photo|scan|image/i.test(c)),
		[],
		`no column for the photo: ${columns}`,
	);
});

test('2a.export.gone-printing: cards whose printing the index no longer holds are exported in both layouts, their printing attributes empty', async (t) => {
	const [titan, wings, kor] = await Promise.all([
		printing('m11', '146'),
		printing('me2', '199'),
		printing('zen', '21'),
	]);
	// The library is made on the real index; the server then starts on a refreshed one holding zen 21 only.
	const refreshed = await generatedIndex({ printings: ['zen 21'] });
	const dataDir = newDataDir();
	const first = await startServer(t, { dataDir });
	await importCards(
		first,
		`${HEAD}2,Inferno Titan,m11,146,\n1,Wings of Aesthir,me2,199,foil\n1,Kor Outfitter,zen,21,\n`,
	);
	await first.stop();
	fs.rmSync(path.join(dataDir, 'index')); // the link, not the index
	fs.symlinkSync(refreshed, path.join(dataDir, 'index'));
	const server = await startServer(t, { dataDir });
	const stored = rows(server);
	const gone = stored.filter((r) => r.scryfall_id !== kor.scryfall_id);
	assert.deepEqual(gone.map((r) => r.scryfall_id).sort(), [titan.scryfall_id, wings.scryfall_id].sort());

	const full = await exported(server, 'full');
	const moxfield = await exported(server, 'moxfield');

	for (const r of gone) {
		const line = full.lines.find((l) => l.card_id === r.card_id);
		assert.ok(line, `full: ${r.name} exported`);
		assert.deepEqual(
			[line.name, line.set_code, line.collector_number, line.count, line.scryfall_id],
			[r.name, r.set_code, r.collector_number, String(r.count), r.scryfall_id],
			`full: ${r.name} as stored`,
		);
		assert.deepEqual(
			[line.set_name, line.rarity, line.artist, line.colors, line.mana_value],
			['', '', '', '', ''],
			`full: ${r.name}, no printing attributes`,
		);
		const mox = moxfield.lines.find(
			(l) =>
				l.Edition === r.set_code &&
				l['Collector Number'] === r.collector_number &&
				l.Foil === (r.foil ? 'foil' : ''),
		);
		assert.ok(mox, `moxfield: ${r.name} exported`);
		assert.deepEqual([mox.Name, mox.Count], [r.name, String(r.count)], `moxfield: ${r.name}`);
	}
	// The card the refreshed index still holds keeps its attributes.
	const known = full.lines.find((l) => l.scryfall_id === kor.scryfall_id);
	assert.deepEqual([known?.set_name, known?.artist], [kor.set_name, kor.artist], 'zen 21, its attributes');
});

test('2a.export.old-row-without-printing: rows from before every card had a printing are exported in both layouts, their printing id empty', async (t) => {
	// A database as a version from before the rules left it (the table alone): a scan that matched
	// nothing ("Unknown", no set or number), an import row the index did not know (zzz 1), and zen 21.
	const kor = await printing('zen', '21');
	const dataDir = newDataDir();
	const db = new DatabaseSync(path.join(dataDir, 'cards.db'));
	db.exec(`CREATE TABLE cards (
		card_id TEXT PRIMARY KEY, scryfall_id TEXT, name TEXT NOT NULL, set_code TEXT, collector_number TEXT,
		foil INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
	)`);
	const add = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)');
	add.run(
		'old-null-1',
		null,
		'Unknown',
		null,
		null,
		1,
		'2020-01-01T00:00:00.000Z',
		'2020-01-01T00:00:00.000Z',
	);
	add.run('old-null-2', null, 'Ghost', 'zzz', '1', 3, '2020-01-02T00:00:00.000Z', '2020-01-02T00:00:00.000Z');
	add.run(
		'old-kor',
		kor.scryfall_id,
		kor.name,
		'zen',
		'21',
		1,
		'2020-01-03T00:00:00.000Z',
		'2020-01-03T00:00:00.000Z',
	);
	db.close();
	const server = await startServer(t, { dataDir });

	const full = await exported(server, 'full');
	const moxfield = await exported(server, 'moxfield');

	for (const [id, name, set, number, count] of [
		['old-null-1', 'Unknown', '', '', '1'],
		['old-null-2', 'Ghost', 'zzz', '1', '3'],
	]) {
		const line = full.lines.find((l) => l.card_id === id);
		assert.ok(line, `full: ${id} exported`);
		assert.deepEqual(
			[line.name, line.set_code, line.collector_number, line.count, line.scryfall_id],
			[name, set, number, count, ''],
			`full: ${id}, the printing id empty`,
		);
		const mox = moxfield.lines.filter((l) => l.Name === name);
		assert.deepEqual(
			mox.map((l) => [l.Edition, l['Collector Number'], l.Count]),
			[[set, number, count]],
			`moxfield: ${id} exported`,
		);
	}
});
