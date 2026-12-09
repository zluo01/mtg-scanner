import assert from 'node:assert/strict';
import { test } from 'node:test';
import { printing, request, rows, type Server, startServer } from '../harness/server.ts';

// The printing is looked up preferring the row's language, then English, then whatever is there; a
// language Moxfield does not name is English (moxfield.ts, header and MoxfieldRow.lang; metadata.ts,
// findPrinting). Last Modified, in Moxfield's form, is UTC; when it is not a date the card is added now
// (moxfield.ts, parseMoxfieldTimestamp and MoxfieldRow.modified_at; db.ts, NewCard.created_at).

/** POST /api/import?mode=set with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string) {
	return request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

test('2a.import.class.language-japanese: a Japanese row is matched to neo 299, whose one printing is Japanese', async (t) => {
	const server = await startServer(t);
	const mountain = await printing('neo', '299');
	assert.equal(mountain.lang, 'ja', 'the only printing at that number is Japanese');

	const reply = await post(
		server,
		'Count,Name,Edition,Collector Number,Language\n1,Mountain,neo,299,Japanese\n1,Mountain,neo,299,japanese\n',
	);

	assert.equal(reply.status, 200);
	assert.equal(reply.body.unmatched, 0);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.count]),
		[[mountain.scryfall_id, 2]],
		'both rows matched',
	);
});

test('2a.import.class.language-code-or-unknown: a language written as a code, unknown, or empty is read as English, then the only printing', async (t) => {
	const server = await startServer(t);
	const mountain = await printing('neo', '299');

	const reply = await post(
		server,
		'Count,Name,Edition,Collector Number,Language\n1,Mountain,neo,299,ja\n1,Mountain,neo,299,Klingon\n1,Mountain,neo,299,\n',
	);

	assert.equal(reply.status, 200);
	assert.equal(reply.body.unmatched, 0);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.count]),
		[[mountain.scryfall_id, 3]],
		'all three rows matched',
	);
});

test('2a.import.class.date-moxfield: a Last Modified of 2026-09-01 00:24:01.653000 makes created_at 2026-09-01T00:24:01.653Z', async (t) => {
	const server = await startServer(t);

	const reply = await post(
		server,
		'Count,Name,Edition,Collector Number,Last Modified\n1,Inferno Titan,m11,146,2026-09-01 00:24:01.653000\n',
	);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		rows(server).map((r) => r.created_at),
		['2026-09-01T00:24:01.653Z'],
	);
});

test('2a.import.class.date-garbage: a Last Modified that is not a date makes created_at the time of the import', async (t) => {
	const server = await startServer(t);
	const three = await Promise.all([printing('m11', '146'), printing('zen', '21'), printing('me2', '199')]);

	const from = new Date().toISOString();
	const reply = await post(
		server,
		'Count,Name,Edition,Collector Number,Last Modified\n' +
			'1,Inferno Titan,m11,146,last tuesday\n1,Kor Outfitter,zen,21,yesterday\n1,Wings of Aesthir,me2,199,\n',
	);
	const to = new Date().toISOString();

	assert.equal(reply.status, 200);
	const stored = rows(server);
	assert.deepEqual(stored.map((r) => r.scryfall_id).sort(), three.map((p) => p.scryfall_id).sort());
	for (const r of stored) {
		assert.ok(
			from <= r.created_at && r.created_at <= to,
			`${r.name}: created ${r.created_at}, not between ${from} and ${to}`,
		);
	}
});
