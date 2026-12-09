import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import { data } from '../harness/config.ts';
import {
	assertStoreConsistent,
	generatedIndex,
	launchServer,
	library,
	newDataDir,
	type Printing,
	photo,
	printing,
	type Server,
	startServer,
} from '../harness/server.ts';

// README.md, Keeping it running, Updates: "A library written before the one-row-per-printing rule is folded
// once on the next start, logged, and then locked by the index; later starts do nothing." library.ts
// dedupeAll: the oldest row survives with the newest added date; db.ts merge: counts add; Phase 5, One row
// per printing + foil: the survivor keeps its id, takes the newest added date and inherits the folded row's
// photo if it had none. db.ts CardStore.open and schema.sql: a database that does not break the rule gets
// the unique index, and every older database gets the printing triggers, when it is opened.

/** A row as an older version wrote it: no printing for a card from before every card needed one. */
type OldRow = [cardId: string, card: Printing | null, foil: 0 | 1, count: number, added: string];

/** A library as an older version left it, in a new data directory: the table alone, with these rows and photos. */
function oldLibrary(
	rows: OldRow[],
	options: { photos?: Record<string, string>; between?: boolean; artist?: boolean } = {},
): string {
	const dataDir = newDataDir();
	const db = new DatabaseSync(path.join(dataDir, 'cards.db'));
	db.exec(`CREATE TABLE cards (
		card_id TEXT PRIMARY KEY, scryfall_id TEXT, name TEXT NOT NULL, set_code TEXT, collector_number TEXT,
		foil INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
	)`);
	// The column Phase 5 says was dropped by hand.
	if (options.artist) db.exec('ALTER TABLE cards ADD COLUMN artist TEXT');
	// Between the two rules: the one-row-per-printing index, and no trigger yet.
	if (options.between) {
		db.exec('CREATE INDEX idx_cards_scryfall_id ON cards (scryfall_id)');
		db.exec(
			'CREATE UNIQUE INDEX uq_cards_printing ON cards (scryfall_id, foil) WHERE scryfall_id IS NOT NULL',
		);
	}
	const insert = db.prepare(
		'INSERT INTO cards (card_id, scryfall_id, name, set_code, collector_number, foil, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
	);
	for (const [id, card, foil, count, added] of rows) {
		const at = `${added}T00:00:00.000Z`;
		insert.run(
			id,
			card?.scryfall_id ?? null,
			card?.name ?? 'Unknown',
			card?.set_code ?? null,
			card?.collector_number ?? null,
			foil,
			count,
			at,
			at,
		);
	}
	db.close();
	if (options.photos) fs.mkdirSync(path.join(dataDir, 'scans'));
	for (const [id, name] of Object.entries(options.photos ?? {})) {
		fs.copyFileSync(photo(name), path.join(dataDir, 'scans', `${id}.jpg`));
	}
	return dataDir;
}

/** Inferno Titan in three rows and in two foil, Kor Outfitter in two, Wings of Aesthir once. */
async function duplicates(): Promise<OldRow[]> {
	const [titan, kor, wings] = await Promise.all([
		printing('m11', '146'),
		printing('zen', '21'),
		printing('me2', '199'),
	]);
	return [
		['titan-old', titan, 0, 1, '2020-01-01'],
		['titan-mid', titan, 0, 2, '2021-06-01'],
		['titan-new', titan, 0, 1, '2022-03-01'],
		['titan-foil', titan, 1, 1, '2021-01-01'],
		['titan-foil-new', titan, 1, 2, '2022-06-01'],
		['kor-old', kor, 0, 3, '2019-05-05'],
		['kor-new', kor, 0, 1, '2023-07-07'],
		['wings', wings, 0, 1, '2018-02-02'],
	];
}

/** Every printing + foil in one row already. */
async function noDuplicates(): Promise<OldRow[]> {
	const [titan, kor] = await Promise.all([printing('m11', '146'), printing('zen', '21')]);
	return [
		['titan', titan, 0, 3, '2020-01-01'],
		['titan-foil', titan, 1, 1, '2021-01-01'],
		['kor', kor, 0, 1, '2019-05-05'],
	];
}

const WITHOUT_PRINTING: OldRow[] = [
	['unknown-1', null, 0, 1, '2024-01-01'],
	['unknown-2', null, 0, 2, '2024-02-02'],
];

/**
 * The survivors have none or one; the folded rows each have their own, but for the newer foil Titan,
 * which has none beside its survivor's.
 */
const PHOTOS = {
	'titan-mid': 'single-m11-146.jpg',
	'titan-new': 'single-neo-172.jpg',
	'kor-old': 'single-zen-21.jpg',
	'kor-new': 'empty.jpg',
	'titan-foil': 'binder.jpg',
};

/** What a data directory has stored, read from its files: the rows, the schema and a digest of each photo. */
function stored(dataDir: string) {
	const db = new DatabaseSync(path.join(dataDir, 'cards.db'), { readOnly: true });
	const all = (sql: string) =>
		db
			.prepare(sql)
			.all()
			.map((r) => ({ ...r }));
	const scans = path.join(dataDir, 'scans');
	const digest = (name: string) =>
		createHash('sha256')
			.update(fs.readFileSync(path.join(scans, name)))
			.digest('hex');
	try {
		return {
			rows: all('SELECT * FROM cards ORDER BY card_id'),
			schema: all('SELECT type, name, sql FROM sqlite_master ORDER BY type, name'),
			photos: Object.fromEntries(
				(fs.existsSync(scans) ? fs.readdirSync(scans).sort() : []).map((n) => [n, digest(n)]),
			),
		};
	} finally {
		db.close();
	}
}

/** The database's refusal of a change, or null if it took it (it is rolled back either way). */
function refusal(dataDir: string, sql: string, ...values: (string | number | null)[]): string | null {
	const db = new DatabaseSync(path.join(dataDir, 'cards.db'));
	db.exec('BEGIN');
	try {
		db.prepare(sql).run(...values);
		return null;
	} catch (err) {
		return (err as Error).message;
	} finally {
		db.exec('ROLLBACK');
		db.close();
	}
}

const ADD_ROW =
	'INSERT INTO cards (card_id, scryfall_id, name, foil, count, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)';

/**
 * A start's lines, as they stand once it listens, without what differs from one start of a library to
 * the next: time stamps, durations and the port.
 */
const startLines = (server: Server) =>
	server
		.output()
		.split('\n')
		.map((line) =>
			line
				.replace(/^\[[^\]]*\] /, '')
				.replace(/\(\d+(\.\d+)?s\)/g, '(#s)')
				.replace(/:\d+$/, ':#'),
		);

/**
 * What a start logged that a later start of the same library, with nothing left to do, does not: the
 * server is stopped and started again (that start is the route 2a.process.upgrade.second-start's).
 */
async function loggedOnce(t: TestContext, server: Server, lines: string[]): Promise<string[]> {
	await server.stop();
	const later = startLines(await startServer(t, { dataDir: server.dataDir }));
	return lines.filter((line) => !later.includes(line));
}

test('2a.process.upgrade.dups-no-photos: a library from before the rule is folded at the start, which logs it: each printing + foil, the foil pair as well, keeps its oldest row, with the counts added and the newest added date, and the database then refuses a second row', async (t) => {
	const titan = await printing('m11', '146');
	const server = await startServer(t, { dataDir: oldLibrary(await duplicates()) });
	const lines = startLines(server);

	assert.deepEqual(
		stored(server.dataDir).rows.map((r) => [r.card_id, r.foil, r.count, r.created_at]),
		[
			['kor-old', 0, 4, '2023-07-07T00:00:00.000Z'],
			['titan-foil', 1, 3, '2022-06-01T00:00:00.000Z'],
			['titan-old', 0, 4, '2022-03-01T00:00:00.000Z'],
			['wings', 0, 1, '2018-02-02T00:00:00.000Z'],
		],
		'the oldest row of each printing + foil, with the copies of the others and the newest added date',
	);
	const now = new Date().toISOString();
	for (const foil of [0, 1]) {
		assert.match(
			refusal(server.dataDir, ADD_ROW, 'titan-again', titan.scryfall_id, titan.name, foil, now, now) ??
				'taken',
			/UNIQUE/,
			`a second row of Inferno Titan, ${foil ? 'foil' : 'not foil'}, is refused by the unique index`,
		);
	}
	assert.notDeepEqual(await loggedOnce(t, server, lines), [], 'the start logs the fold');
});

test('2a.process.upgrade.dups-photos: at the fold a survivor with a photo keeps it, a survivor without one takes a folded row’s, and the folded rows’ photos are removed; the fold is logged', async (t) => {
	const dataDir = oldLibrary(await duplicates(), { photos: PHOTOS });
	const before = stored(dataDir).photos;
	const server = await startServer(t, { dataDir });
	const lines = startLines(server);

	const after = stored(server.dataDir);
	assert.deepEqual(
		after.rows.map((r) => r.card_id),
		['kor-old', 'titan-foil', 'titan-old', 'wings'],
		'folded into the oldest rows',
	);
	assert.deepEqual(
		Object.keys(after.photos),
		['kor-old.jpg', 'titan-foil.jpg', 'titan-old.jpg'],
		'the folded rows’ photos removed',
	);
	assert.equal(after.photos['kor-old.jpg'], before['kor-old.jpg'], 'Kor Outfitter keeps its own photo');
	// Which of the two folded rows' photos it takes is not stated (2a.process.upgrade.dups-several-photos).
	assert.ok(
		[before['titan-mid.jpg'], before['titan-new.jpg']].includes(after.photos['titan-old.jpg']),
		'Inferno Titan takes the photo of a row folded into it',
	);
	assert.equal(after.photos['titan-foil.jpg'], before['titan-foil.jpg'], 'the foil Titan’s photo untouched');
	assert.deepEqual(
		(await library(server)).map((c) => [c.card_id, c.has_photo]).sort(),
		[
			['kor-old', true],
			['titan-foil', true],
			['titan-old', true],
			['wings', false],
		],
		'has_photo',
	);
	assert.notDeepEqual(await loggedOnce(t, server, lines), [], 'the start logs the fold');
});

test('2a.process.upgrade.rule-no-dups: a library from before the rule with no duplicate is given the unique index and the printing triggers at the start, its rows unchanged', async (t) => {
	const titan = await printing('m11', '146');
	const dataDir = oldLibrary(await noDuplicates());
	const before = stored(dataDir).rows;
	const server = await startServer(t, { dataDir });

	assert.deepEqual(stored(server.dataDir).rows, before, 'every row as it was');
	const now = new Date().toISOString();
	assert.match(
		refusal(server.dataDir, ADD_ROW, 'titan-again', titan.scryfall_id, titan.name, 0, now, now) ?? 'taken',
		/UNIQUE/,
		'a second row of Inferno Titan, not foil, is refused by the unique index',
	);
	assert.match(
		refusal(server.dataDir, ADD_ROW, 'no-printing', null, 'Unknown', 0, now, now) ?? 'taken',
		/a card needs a printing/,
		'a new row without a printing is refused',
	);
	assert.match(
		refusal(server.dataDir, "UPDATE cards SET scryfall_id = NULL WHERE card_id = 'kor'") ?? 'taken',
		/a card needs a printing/,
		'a row’s printing cleared is refused',
	);
});

test('2a.process.upgrade.second-start: on each of six older libraries, the start after the one that brought it up to date does nothing again: no fold, no line about one, the database and the photos as that start left them', async (t) => {
	const [dups, single] = await Promise.all([duplicates(), noDuplicates()]);
	const libraries: [name: string, dataDir: string, folds: boolean][] = [
		['duplicates', oldLibrary(dups), true],
		['duplicates with photos', oldLibrary(dups, { photos: PHOTOS }), true],
		['no duplicate', oldLibrary(single), false],
		['between the two rules', oldLibrary([...single, ...WITHOUT_PRINTING], { between: true }), false],
		['before both rules', oldLibrary([...dups, ...WITHOUT_PRINTING], { photos: PHOTOS }), true],
		['with the old artist column', oldLibrary(dups, { artist: true }), true],
	];
	for (const [name, dataDir, folds] of libraries) {
		const first = await startServer(t, { dataDir });
		const firstLines = startLines(first);
		const left = stored(dataDir);
		await first.stop();

		const second = await startServer(t, { dataDir });

		const secondLines = startLines(second);
		assert.deepEqual(
			stored(dataDir),
			left,
			`${name}: the database and the photos as the first start left them`,
		);
		assert.deepEqual(
			secondLines.filter((line) => !firstLines.includes(line)),
			[],
			`${name}: the second start logs nothing the first did not`,
		);
		if (folds) {
			assert.notDeepEqual(
				firstLines.filter((line) => !secondLines.includes(line)),
				[],
				`${name}: the first start's line about its fold is not logged again`,
			);
		}
		await assertStoreConsistent(second);
		await second.stop();
	}
});

test('2a.process.upgrade.after-broken-metadata: after a start that folded the library and then stopped on a metadata file one row short of its index, the start on the right index folds nothing again and changes nothing stored', async (t) => {
	const dataDir = oldLibrary(await duplicates(), { photos: PHOTOS });
	// The state: a first start on an index whose metadata file has one row fewer than its vectors.
	const [two, one] = await Promise.all([
		generatedIndex({ printings: ['m11 146', 'zen 21'] }),
		generatedIndex({ printings: ['m11 146'] }),
	]);
	const index = path.join(dataDir, 'index');
	fs.rmSync(index); // the link to the real index, not the index
	fs.mkdirSync(index);
	fs.symlinkSync(path.join(two, 'card_index.faiss'), path.join(index, 'card_index.faiss'));
	fs.symlinkSync(path.join(one, 'card_metadata.parquet'), path.join(index, 'card_metadata.parquet'));
	const broken = await launchServer(t, { dataDir });
	assert.equal(broken.started, false, 'the state: that start stops');
	const left = stored(dataDir);
	assert.deepEqual(
		left.rows.map((r) => r.card_id),
		['kor-old', 'titan-foil', 'titan-old', 'wings'],
		'the state: that start folded the library',
	);
	// The real metadata put back.
	fs.rmSync(index, { recursive: true });
	fs.symlinkSync(path.join(data(), 'index'), index);

	const server = await startServer(t, { dataDir });

	assert.deepEqual(
		stored(server.dataDir),
		left,
		'the rows, the schema and the photos as that start left them',
	);
});
