import assert from 'node:assert/strict';
import { test } from 'node:test';
import { printing, request, rows, type Server, startServer } from '../harness/server.ts';

// Moxfield writes "foil", "etched" or nothing in its Foil column; foil and etched are both foil here
// (moxfield.ts, MoxfieldRow.foil; Phase 5, Experiment 5).

/** POST /api/import?mode=set with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string) {
	return request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';

test('2a.import.class.foil-foil: a row whose Foil is "foil" makes a foil card', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	const reply = await post(server, `${HEAD}1,Inferno Titan,m11,146,foil\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.foil, r.count]),
		[[titan.scryfall_id, 1, 1]],
		'one foil card',
	);
});

test('2a.import.class.foil-etched: a row whose Foil is "etched" makes a foil card', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	const reply = await post(server, `${HEAD}1,Inferno Titan,m11,146,etched\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.foil, r.count]),
		[[titan.scryfall_id, 1, 1]],
		'one foil card',
	);
});

test('2a.import.class.foil-empty: a row whose Foil is empty makes a card that is not foil', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	const reply = await post(server, `${HEAD}1,Inferno Titan,m11,146,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.foil, r.count]),
		[[titan.scryfall_id, 0, 1]],
		'one card, not foil',
	);
});
