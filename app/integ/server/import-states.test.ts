import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	generatedIndex,
	importCards,
	indexOf,
	newDataDir,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

/** POST /api/import with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string, mode: 'set' | 'add') {
	return request(server, `/api/import?mode=${mode}`, {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';

// Add mode adds the file's copies in one statement, whatever else is writing (upsert.sql).
test('2a.import.concurrent.two-adds: two add-mode imports at once both apply: x2, then 2 and 3 more, is x7', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	await importCards(server, `${HEAD}2,Inferno Titan,m11,146,\n`);

	const replies = await Promise.all([
		post(server, `${HEAD}2,Inferno Titan,m11,146,\n`, 'add'),
		post(server, `${HEAD}3,Inferno Titan,m11,146,\n`, 'add'),
	]);

	assert.deepEqual(
		replies.map((r) => [r.status, r.body.updated]),
		[
			[200, 1],
			[200, 1],
		],
	);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.foil, r.count]),
		[[titan.scryfall_id, 0, 7]],
	);
});

// An import that lands on a card already held folds into it (shared/api.ts, CardEntry; README.md,
// "imports add to what is there"), also beside a card whose printing the index no longer holds.
test('2a.import.gone.known-row-folds: beside a card whose printing the index dropped, a row of a known printing folds into its card', async (t) => {
	const [kor, titan] = await Promise.all([printing('zen', '21'), printing('m11', '146')]);
	// The library is made on the real index, then the server starts on a refreshed one without m11 146.
	const refreshed = await generatedIndex({ printings: ['zen 21'] });
	const dataDir = newDataDir();
	const first = await startServer(t, { dataDir });
	await importCards(first, `${HEAD}2,Inferno Titan,m11,146,\n1,Kor Outfitter,zen,21,\n`);
	await first.stop();
	fs.rmSync(path.join(dataDir, 'index')); // the link, not the index
	fs.symlinkSync(refreshed, path.join(dataDir, 'index'));
	const server = await startServer(t, { dataDir });
	assert.equal(
		(await indexOf(dataDir)).byId.has(titan.scryfall_id),
		false,
		'the index no longer holds m11 146',
	);
	const held = rows(server);
	const known = held.find((r) => r.scryfall_id === kor.scryfall_id)!;
	const gone = held.find((r) => r.scryfall_id === titan.scryfall_id)!;

	const reply = await post(server, `${HEAD}1,Kor Outfitter,zen,21,\n`, 'add');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 1, added: 0, updated: 1, unmatched: 0, unmatched_names: [] });
	const after = rows(server);
	assert.equal(after.length, 2, 'no card added');
	assert.equal(after.find((r) => r.card_id === known.card_id)?.count, 2, 'the known card, one copy more');
	assert.deepEqual(
		after.find((r) => r.card_id === gone.card_id),
		gone,
		'the card whose printing is gone untouched',
	);
});
