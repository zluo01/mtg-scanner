import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
	indexOf,
	newDataDir,
	printing,
	rows,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

// README.md, Keeping it running, Updates: "A library written before the one-row-per-printing rule is
// folded once on the next start, logged, and then locked by the index; later starts do nothing."

/**
 * The start-up lines of a server, without what differs from one start to the next: the time stamp, and
 * every number (durations, the port, counts).
 */
const startLines = (server: Server) =>
	server
		.output()
		.split('\n')
		.map((line) => line.replace(/^\[[^\]]*\] /, '').replace(/\d+/g, '#'));

test('2a.log.start-and-stop: a library from before the rule is folded on the next start, which logs it; the start after that folds and logs nothing', async (t) => {
	// A database as a version from before the rule left it: the table alone, Kor Outfitter on two rows.
	const kor = await printing('zen', '21');
	const dataDir = newDataDir();
	const db = new DatabaseSync(path.join(dataDir, 'cards.db'));
	db.exec(`CREATE TABLE cards (
		card_id TEXT PRIMARY KEY, scryfall_id TEXT, name TEXT NOT NULL, set_code TEXT, collector_number TEXT,
		foil INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
	)`);
	const add = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)');
	for (const [id, at] of [
		['kor-a', '2020-01-01T00:00:00.000Z'],
		['kor-b', '2020-01-02T00:00:00.000Z'],
	]) {
		add.run(id!, kor.scryfall_id, kor.name, 'zen', '21', at!, at!);
	}
	db.close();

	const first = await startServer(t, { dataDir });
	assert.deepEqual(
		rows(first).map((r) => [r.scryfall_id, r.count]),
		[[kor.scryfall_id, 2]],
		'folded: one row holds both copies',
	);
	const firstLines = startLines(first);
	const folded = snapshot(first);
	await first.stop(); // SIGTERM

	const second = await startServer(t, { dataDir });

	assert.deepEqual(snapshot(second), folded, 'the second start changes nothing');
	const secondLines = startLines(second);
	assert.ok(
		firstLines.some((line) => !secondLines.includes(line)),
		`the first start logs what it did, which the second does not:\n${first.output()}`,
	);
	assert.deepEqual(
		secondLines.filter((line) => !firstLines.includes(line)),
		[],
		'the second start logs nothing the first did not',
	);
});

// Phase 6, open decision 20 (decided: fix): the start log gave "114818 printings indexed", the number of
// index rows, where there are 112,771 printings. A two-faced card has a row per face and a renumbered
// promo a row per number (identify.ts), so the printings are the index's distinct Scryfall ids.
test('2a.log.start-printings: the start log gives the number of printings indexed, the index’s distinct Scryfall ids, not its rows', async (t) => {
	const server = await startServer(t);
	const index = await indexOf(server.dataDir);
	assert.ok(index.byId.size < index.rows.length, 'the index has more rows than printings');

	assert.match(server.output(), new RegExp(`(^|\\D)${index.byId.size} printings\\b`, 'm'));
});
