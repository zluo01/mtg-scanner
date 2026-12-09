import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import {
	indexOf,
	photo,
	photos,
	printing,
	request,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

/** A printing id the index does not hold, as one an index refresh dropped. */
const GONE = 'ffffffff-0000-4000-8000-000000000001';

/**
 * G1, a card of a printing the index does not hold, with a photo; G2, the same printing in foil, two
 * copies, without one: written into the database while the server was stopped.
 */
async function withGonePrinting(t: TestContext): Promise<Server> {
	const first = await startServer(t);
	await first.stop();
	const db = new DatabaseSync(path.join(first.dataDir, 'cards.db'));
	const add = db.prepare(
		'INSERT INTO cards (card_id, scryfall_id, name, set_code, collector_number, foil, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
	);
	const at = '2026-03-01T10:00:00.000Z';
	add.run('g1', GONE, 'Gone Outfitter', 'zen', '999', 0, 1, at, at);
	add.run('g2', GONE, 'Gone Outfitter', 'zen', '999', 1, 2, at, at);
	db.close();
	fs.copyFileSync(photo('single-zen-21.jpg'), path.join(first.dataDir, 'scans', 'g1.jpg'));
	return startServer(t, { dataDir: first.dataDir });
}

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

test('2a.cards.update.printing-not-in-index: a card whose printing the index no longer holds takes a copy more and a new name, refuses its own printing as unknown, folds into its foil twin with its photo, and takes a printing the index holds', async (t) => {
	const server = await withGonePrinting(t);
	const azusa = await printing('neo', '172');
	assert.equal((await indexOf()).byId.has(GONE), false, 'the state: the index does not hold the printing');

	// README, Keeping it running: the library keeps working with an older index.
	const more = await put(server, 'g1', { count_change: 1 });
	assert.deepEqual([more.status, more.body.card?.count], [200, 2], 'a copy more');
	const renamed = await put(server, 'g1', { name: 'Still gone' });
	assert.deepEqual([renamed.status, renamed.body.card?.name], [200, 'Still gone'], 'a new name');

	// Phase 6, Validation, row 2: a printing the index does not know is refused, the card unchanged.
	const before = snapshot(server);
	const own = await put(server, 'g1', { scryfall_id: GONE });
	assert.equal(own.status, 400, 'its own printing, sent back, is unknown');
	assert.deepEqual(snapshot(server), before, 'nothing changed');

	// Phase 5, one row per printing + foil: the flip folds into G2, which inherits G1's photo.
	const folded = await put(server, 'g1', { foil: true });
	assert.deepEqual(
		[folded.status, folded.body.card?.card_id, folded.body.card?.count, folded.body.card?.has_photo],
		[200, 'g2', 4, true],
	);
	assert.deepEqual(photos(server), ['g2.jpg']);
	assert.ok(
		fs
			.readFileSync(path.join(server.dataDir, 'scans', 'g2.jpg'))
			.equals(fs.readFileSync(photo('single-zen-21.jpg'))),
		"G1's photo",
	);

	// A printing the index holds, as "Wrong card?" sends it, with its labels.
	const known = await put(server, 'g2', {
		scryfall_id: azusa.scryfall_id,
		name: azusa.name,
		set_code: azusa.set_code,
		collector_number: azusa.collector_number,
	});
	assert.deepEqual(
		[known.status, known.body.card?.scryfall_id, known.body.card?.rarity],
		[200, azusa.scryfall_id, azusa.rarity],
	);
});
