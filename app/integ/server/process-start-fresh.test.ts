import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { indexOf, photo, photos, printing, request, startServer } from '../harness/server.ts';

// README.md, Provision the data directory: with the four files in place "the server creates the rest";
// cards.db is the SQLite library (WAL), created on first run, and scans/ holds the photos. Phase 5,
// Server: the start loads the index, the metadata and the model. README.md, Keeping it running: GET
// /api/health returns { ok, cards_indexed, library_size }; shared/api.ts: cards_indexed is the number of
// printings in the index (Phase 6, open decision 20: printings, not index rows).

test('2a.process.start.fresh: on a data directory holding only the four files, the server keeps running, makes cards.db in WAL mode and an empty scans/, and health answers ok with the index’s printings and an empty library', async (t) => {
	const server = await startServer(t); // newDataDir: index/ and models/ linked, nothing else
	const titan = await printing('m11', '146');

	const health = await request(server, '/api/health');
	// The model, the index and the metadata at work: a photo of Inferno Titan is found as m11 146.
	const identified = await request(server, '/api/identify', {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo('single-m11-146.jpg')),
	});

	assert.deepEqual(
		[health.status, health.body],
		[200, { ok: true, cards_indexed: (await indexOf()).byId.size, library_size: 0 }],
	);
	assert.equal(identified.status, 200);
	assert.deepEqual(
		[identified.body.candidates[0]?.scryfall_id, identified.body.candidates[0]?.name],
		[titan.scryfall_id, titan.name],
	);
	const db = new DatabaseSync(path.join(server.dataDir, 'cards.db'), { readOnly: true });
	try {
		const { journal_mode } = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
		assert.equal(journal_mode, 'wal', 'cards.db, in WAL mode');
	} finally {
		db.close();
	}
	assert.ok(fs.statSync(path.join(server.dataDir, 'scans')).isDirectory(), 'scans/ made');
	assert.deepEqual(photos(server), [], 'and empty');
	assert.equal(server.running, true, 'still running');
});
