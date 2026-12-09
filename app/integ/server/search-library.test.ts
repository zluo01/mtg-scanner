import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { importCards, printing, request, type Server, startServer } from '../harness/server.ts';

// README, API: GET /api/search?q= searches "over the reference index": what the library holds, and
// whether it can be written at the moment, changes nothing in the answer.

/** The answers to the route's two queries, encoded as the client does (web/src/lib/api.ts). */
async function answers(server: Server): Promise<unknown[]> {
	const out = [];
	for (const q of ['m11 146', 'zen 21']) {
		const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
		assert.equal(reply.status, 200, q);
		out.push(reply.body);
	}
	return out;
}

test('2a.search.library-state-independent: "m11 146" and "zen 21" answer the same on an empty library, with both printings held, with a row the index does not hold, and while another writer holds the database', async (t) => {
	const first = await startServer(t);
	const titan = await printing('m11', '146');
	const kor = await printing('zen', '21');

	const empty = await answers(first);
	assert.deepEqual(
		empty.map((a) => (a as { cards: { scryfall_id: string }[] }).cards[0]?.scryfall_id),
		[titan.scryfall_id, kor.scryfall_id],
		'each finds its printing first',
	);

	await importCards(
		first,
		'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n2,Kor Outfitter,zen,21\n',
	);
	assert.deepEqual(await answers(first), empty, 'both printings held');

	// A row whose printing the index does not hold, as an index refresh that dropped it leaves one.
	await first.stop();
	const db = new DatabaseSync(path.join(first.dataDir, 'cards.db'));
	const at = '2026-03-01T10:00:00.000Z';
	db.prepare(
		'INSERT INTO cards (card_id, scryfall_id, name, set_code, collector_number, foil, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
	).run('gone', 'ffffffff-0000-4000-8000-000000000001', 'Gone Outfitter', 'zen', '999', 0, 1, at, at);
	db.close();
	const server = await startServer(t, { dataDir: first.dataDir });
	assert.deepEqual(await answers(server), empty, 'a row the index does not hold');

	const other = new DatabaseSync(path.join(server.dataDir, 'cards.db'));
	other.exec('BEGIN IMMEDIATE');
	try {
		assert.deepEqual(await answers(server), empty, 'another writer holding the database');
	} finally {
		other.exec('ROLLBACK');
		other.close();
	}
});
