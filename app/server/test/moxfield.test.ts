import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import { CardStore } from '../src/db.ts';
import { CardCatalog } from '../src/metadata.ts';
import { importMoxfield, parseMoxfieldCsv, parseMoxfieldTimestamp } from '../src/moxfield.ts';
import { meta, stores, tempDir } from './helpers.ts';

const HEADER =
	'"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"';
const row = (
	count: number,
	name: string,
	set: string,
	num: string,
	foil = '',
	lang = 'English',
	modified = '2026-09-01 00:24:01.653000',
) =>
	`"${count}","${count}","${name}","${set}","Near Mint","${lang}","${foil}","","${modified}","${num}","False","False",""`;
const file = (...rows: string[]) => `﻿${[HEADER, ...rows].join('\r\n')}\r\n`;

const PRINTINGS = [
	meta(),
	meta({ scryfall_id: 'sf-bolt-ja', lang: 'ja' }),
	meta({ scryfall_id: 'sf-chain', name: 'Chain Lightning', set_code: 'leg', collector_number: '1' }),
];

test('parseMoxfieldCsv reads the export layout', () => {
	const rows = parseMoxfieldCsv(
		file(row(2, 'Lightning Bolt', 'M11', '146'), row(1, 'Abrade', 'sld', '2179', 'etched', 'Japanese', '')),
	);
	assert.deepEqual(rows, [
		{
			count: 2,
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: false,
			lang: 'en',
			modified_at: '2026-09-01T00:24:01.653Z',
		},
		{
			count: 1,
			name: 'Abrade',
			set_code: 'sld',
			collector_number: '2179',
			foil: true,
			lang: 'ja',
			modified_at: null,
		},
	]);
	// Only the three matching columns are required; count defaults to 1.
	assert.deepEqual(parseMoxfieldCsv('Name,Edition,Collector Number\nBolt,m11,146\n')[0]?.count, 1);
});

test('parseMoxfieldCsv rejects other files and bad rows', () => {
	const bad = (text: string, pattern: RegExp) =>
		assert.throws(
			() => parseMoxfieldCsv(text),
			(e: unknown) => e instanceof HTTPException && e.status === 400 && pattern.test(e.message),
		);
	bad('', /empty/);
	bad('name,set_code,count\nBolt,m11,1\n', /Moxfield/);
	bad(file(row(0, 'Bolt', 'm11', '146')), /Line 2: count/);
	bad(file(row(1, '', 'm11', '146')), /Line 2: missing card name/);
});

test('parseMoxfieldCsv accepts counts from 1 to 9999 and names the line of any other', () => {
	const counts = (...values: string[]) =>
		`Count,Name,Edition,Collector Number\n${values.map((v) => `${v},Bolt,m11,146`).join('\n')}\n`;
	assert.deepEqual(
		parseMoxfieldCsv(counts('1', '9999')).map((r) => r.count),
		[1, 9999],
	);
	for (const bad of ['10000', '99999999999999999999', '1.5', 'abc', '', '-1']) {
		// Two good rows first, so the bad one is on line 4 of the file.
		assert.throws(
			() => parseMoxfieldCsv(counts('1', '9999', bad)),
			(e: unknown) =>
				e instanceof HTTPException &&
				e.status === 400 &&
				e.message === 'Line 4: count must be a whole number between 1 and 9999',
			`count "${bad}"`,
		);
	}
});

test('parseMoxfieldCsv matches headers without case and fills in what a file or a row leaves out', () => {
	// Lower-case headers, and a language Moxfield does not have: read as English.
	assert.deepEqual(
		parseMoxfieldCsv('count,name,edition,collector number,language\n2,Bolt,M11,146,Klingon\n'),
		[
			{
				count: 2,
				name: 'Bolt',
				set_code: 'm11',
				collector_number: '146',
				foil: false,
				lang: 'en',
				modified_at: null,
			},
		],
	);
	// No Count, Foil, Language or Last Modified column, and a second row that stops after the name.
	assert.deepEqual(parseMoxfieldCsv('Name,Edition,Collector Number\nBolt,M11,146\nShort\n'), [
		{
			count: 1,
			name: 'Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: false,
			lang: 'en',
			modified_at: null,
		},
		{
			count: 1,
			name: 'Short',
			set_code: '',
			collector_number: '',
			foil: false,
			lang: 'en',
			modified_at: null,
		},
	]);
});

test('parseMoxfieldTimestamp', () => {
	assert.equal(parseMoxfieldTimestamp('2026-09-01 00:24:01.653000'), '2026-09-01T00:24:01.653Z');
	assert.equal(parseMoxfieldTimestamp('2026-09-01 00:24:01'), '2026-09-01T00:24:01.000Z');
	assert.equal(parseMoxfieldTimestamp(''), null);
	assert.equal(parseMoxfieldTimestamp('yesterday'), null);
});

test('parseMoxfieldTimestamp reads a T separator and any number of fraction digits, and refuses impossible dates', () => {
	assert.equal(parseMoxfieldTimestamp('2026-09-01T00:24:01.5'), '2026-09-01T00:24:01.500Z');
	assert.equal(parseMoxfieldTimestamp('2026-09-01 00:24:01.6531234'), '2026-09-01T00:24:01.653Z');
	assert.equal(parseMoxfieldTimestamp('2026-13-01 00:24:01'), null);
	assert.equal(parseMoxfieldTimestamp('2026-13-45 99:99:99'), null);
});

test('import matches printings by set + number and skips a row the index does not know', async () => {
	const s = await stores(PRINTINGS);
	try {
		const rows = parseMoxfieldCsv(
			file(
				row(2, 'lightning bolt', 'M11', '146', 'foil'),
				row(1, 'Lightning Bolt', 'm11', '146', '', 'Japanese'),
				row(1, 'Some Promo', 'pxyz', '9'),
			),
		);
		assert.deepEqual(importMoxfield(s, rows, 'set'), {
			rows: 3,
			added: 2,
			updated: 0,
			unmatched: 1,
			unmatched_names: ['Some Promo'],
		});
		const lib = s.cards.list();
		assert.equal(lib.length, 2, 'the unknown row is not stored');
		const foil = lib.find((c) => c.foil);
		assert.equal(foil?.scryfall_id, 'sf-bolt');
		assert.equal(foil?.name, 'Lightning Bolt'); // canonical name from the index
		assert.equal(foil?.count, 2);
		assert.equal(foil?.created_at, '2026-09-01T00:24:01.653Z');
		assert.equal(lib.find((c) => !c.foil)?.scryfall_id, 'sf-bolt-ja'); // language preferred
	} finally {
		await s.cleanup();
	}
});

test('a renumbered printing resolves by either number and stays one card', async () => {
	// Scryfall renumbered some promos (2026-01 -> 2026-1); the refreshed index carries both rows.
	const s = await stores([
		meta({ scryfall_id: 'sf-tower', name: 'Command Tower', set_code: 'pmei', collector_number: '2026-01' }),
		meta({ scryfall_id: 'sf-tower', name: 'Command Tower', set_code: 'pmei', collector_number: '2026-1' }),
	]);
	try {
		assert.equal(s.catalog.findPrinting('pmei', '2026-1')?.scryfall_id, 'sf-tower');
		assert.equal(s.catalog.findPrinting('pmei', '2026-01')?.scryfall_id, 'sf-tower');
		const r = importMoxfield(
			s,
			parseMoxfieldCsv(
				file(
					row(1, 'Command Tower', 'pmei', '2026-1', 'foil'),
					row(1, 'Command Tower', 'pmei', '2026-01', 'foil'),
				),
			),
			'set',
		);
		assert.deepEqual([r.added, r.unmatched], [1, 0]);
		assert.equal(s.cards.list()[0]?.count, 2);
	} finally {
		await s.cleanup();
	}
});

test('fullName joins the faces of a double-faced card and ignores duplicate rows', async () => {
	const s = await stores([
		meta({ scryfall_id: 'sf-dfc', name: 'Fell the Profane', set_code: 'mh3', collector_number: '244' }),
		meta({ scryfall_id: 'sf-dfc', name: 'Fell Mire', set_code: 'mh3', collector_number: '244' }),
		meta({ scryfall_id: 'sf-tower', name: 'Command Tower', set_code: 'pmei', collector_number: '2026-01' }),
		meta({ scryfall_id: 'sf-tower', name: 'Command Tower', set_code: 'pmei', collector_number: '2026-1' }),
	]);
	try {
		assert.equal(s.catalog.fullName('sf-dfc'), 'Fell the Profane // Fell Mire');
		assert.equal(s.catalog.fullName('sf-tower'), 'Command Tower');
		assert.equal(s.catalog.fullName('nope'), undefined);
		// The library row keeps the front face; the catalog's first row wins.
		importMoxfield(s, parseMoxfieldCsv(file(row(1, 'Fell the Profane // Fell Mire', 'mh3', '244'))), 'set');
		assert.equal(s.cards.list()[0]?.name, 'Fell the Profane');
	} finally {
		await s.cleanup();
	}
});

test('re-importing in set mode is idempotent; add mode stacks copies', async () => {
	const s = await stores(PRINTINGS);
	try {
		const text = file(row(2, 'Lightning Bolt', 'm11', '146'), row(1, 'Chain Lightning', 'leg', '1'));
		importMoxfield(s, parseMoxfieldCsv(text), 'set');
		const again = importMoxfield(s, parseMoxfieldCsv(text), 'set');
		assert.deepEqual(again, { rows: 2, added: 0, updated: 2, unmatched: 0, unmatched_names: [] });
		// By card, not by position: the order of the list is not what this test is about.
		assert.deepEqual(Object.fromEntries(s.cards.list().map((c) => [c.scryfall_id, c.count])), {
			'sf-bolt': 2,
			'sf-chain': 1,
		});

		const more = importMoxfield(
			s,
			parseMoxfieldCsv(
				file(row(3, 'Lightning Bolt', 'm11', '146', '', 'English', '2026-09-02 10:00:00.000000')),
			),
			'add',
		);
		assert.equal(more.updated, 1);
		const grown = s.cards.list().find((c) => c.scryfall_id === 'sf-bolt');
		assert.equal(grown?.count, 5);
		assert.equal(grown?.created_at, '2026-09-02T10:00:00.000Z', 'more copies: newest added date');

		// Set mode with a lower count reduces to the file's count.
		importMoxfield(s, parseMoxfieldCsv(file(row(1, 'Lightning Bolt', 'm11', '146'))), 'set');
		assert.equal(s.cards.list().find((c) => c.scryfall_id === 'sf-bolt')?.count, 1);
		assert.equal(s.cards.count(), 2);
	} finally {
		await s.cleanup();
	}
});

test('two rows for the same card in one file add up, even in set mode', async () => {
	const s = await stores([meta()]);
	try {
		// Both rows resolve to the English printing (no Japanese row in this catalog).
		const text = file(
			row(1, 'Lightning Bolt', 'm11', '146'),
			row(2, 'Lightning Bolt', 'm11', '146', '', 'Japanese'),
		);
		const r = importMoxfield(s, parseMoxfieldCsv(text), 'set');
		assert.equal(r.added, 1);
		assert.equal(s.cards.list()[0]?.count, 3);
		importMoxfield(s, parseMoxfieldCsv(text), 'set');
		assert.equal(s.cards.list()[0]?.count, 3);
	} finally {
		await s.cleanup();
	}
});

test('an existing scanned card absorbs the file row', async () => {
	const s = await stores([meta()]);
	try {
		s.cards.insert({
			card_id: 'scan-1',
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: false,
		});
		const r = importMoxfield(s, parseMoxfieldCsv(file(row(4, 'Lightning Bolt', 'm11', '146'))), 'set');
		assert.deepEqual([r.added, r.updated], [0, 1]);
		assert.equal(s.cards.get('scan-1')?.count, 4);
		assert.equal(s.cards.count(), 1);
	} finally {
		await s.cleanup();
	}
});

/** `2026-09-01` -> Moxfield's "Last Modified" for midnight UTC that day. */
const midnight = (day: string) => `${day} 00:00:00.000000`;

test('rows summed for one printing take the latest Last Modified, wherever it is in the file', async () => {
	const s = await stores([meta()]);
	try {
		// The latest date is on the middle row, so neither "first wins" nor "last wins" gives it.
		const text = file(
			row(1, 'Lightning Bolt', 'm11', '146', '', 'English', midnight('2026-09-01')),
			row(2, 'Lightning Bolt', 'm11', '146', '', 'English', midnight('2026-09-05')),
			row(1, 'Lightning Bolt', 'm11', '146', '', 'English', midnight('2026-09-03')),
		);
		importMoxfield(s, parseMoxfieldCsv(text), 'set');
		assert.equal(s.cards.count(), 1);
		const card = s.cards.list()[0];
		assert.equal(card?.count, 4);
		assert.equal(card?.created_at, '2026-09-05T00:00:00.000Z');
	} finally {
		await s.cleanup();
	}
});

test('a file without dates is added as of now, and a row with no set or number is skipped', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2031-05-06T07:08:09.000Z') });
	const s = await stores([meta()]);
	try {
		const text = 'Count,Name,Edition,Collector Number\n2,Homemade Token,,\n1,Lightning Bolt,m11,146\n';
		assert.deepEqual(importMoxfield(s, parseMoxfieldCsv(text), 'set'), {
			rows: 2,
			added: 1,
			updated: 0,
			unmatched: 1,
			unmatched_names: ['Homemade Token'],
		});
		const [bolt, ...others] = s.cards.list();
		assert.deepEqual(others, []);
		assert.equal(bolt?.scryfall_id, 'sf-bolt');
		assert.equal(bolt?.created_at, '2031-05-06T07:08:09.000Z');
	} finally {
		await s.cleanup();
	}
});

test('unmatched_names lists distinct names, the first 50 only, while unmatched counts rows', async () => {
	const s = await stores([meta()]);
	try {
		// 61 rows over 60 names. The repeat is the second row: inside the first 50, so "distinct" matters.
		const names = ['Name 0', ...Array.from({ length: 60 }, (_, i) => `Name ${i}`)];
		const result = importMoxfield(
			s,
			parseMoxfieldCsv(file(...names.map((name) => row(1, name, 'pxyz', '9')))),
			'set',
		);
		assert.deepEqual(result, {
			rows: 61,
			added: 0,
			updated: 0,
			unmatched: 61,
			unmatched_names: Array.from({ length: 50 }, (_, i) => `Name ${i}`),
		});
		assert.equal(s.cards.count(), 0);
	} finally {
		await s.cleanup();
	}
});

test('an import that fails part-way stores nothing of the file', async () => {
	const { dir, cleanup } = await tempDir();
	const dbFile = path.join(dir, 'cards.db');
	try {
		// A database that refuses to store Chain Lightning, the file's third row.
		CardStore.open(dbFile).close();
		const raw = new DatabaseSync(dbFile);
		raw.exec(`CREATE TRIGGER refuse_chain BEFORE INSERT ON cards WHEN NEW.scryfall_id = 'sf-chain'
			BEGIN SELECT RAISE(ABORT, 'the database refused the row'); END`);
		raw.close();
		const cards = CardStore.open(dbFile);
		cards.insert({
			card_id: 'held',
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: false,
			count: 2,
		});

		const rows = parseMoxfieldCsv(
			file(
				row(5, 'Lightning Bolt', 'm11', '146'),
				row(1, 'Lightning Bolt', 'm11', '146', '', 'Japanese'),
				row(1, 'Chain Lightning', 'leg', '1'),
			),
		);
		const catalog = new CardCatalog(PRINTINGS);
		assert.throws(() => importMoxfield({ cards, catalog }, rows, 'add'), /the database refused the row/);
		assert.equal(cards.get('held')?.count, 2, 'the first row added no copies to the card already held');
		assert.equal(cards.count(), 1, 'the second row, a new card, was not stored');
		cards.close();
	} finally {
		await cleanup();
	}
});

test('add mode keeps the newer added date when the file that adds copies is older', async () => {
	const s = await stores([meta()]);
	try {
		const load = (mode: 'set' | 'add', line: string) => importMoxfield(s, parseMoxfieldCsv(file(line)), mode);
		load('set', row(1, 'Lightning Bolt', 'm11', '146', '', 'English', midnight('2026-09-01')));
		load('add', row(2, 'Lightning Bolt', 'm11', '146', '', 'English', midnight('2020-01-01')));
		assert.equal(s.cards.count(), 1);
		const card = s.cards.list()[0];
		assert.equal(card?.count, 3);
		assert.equal(card?.created_at, '2026-09-01T00:00:00.000Z');
	} finally {
		await s.cleanup();
	}
});
