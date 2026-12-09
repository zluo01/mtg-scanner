import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, printing, request, type Server, snapshot, startServer } from '../harness/server.ts';

// A row the index does not know is skipped and listed by name (README.md, Using the app; Phase 5,
// Import and export); the reply counts it and lists the distinct names, the first 50 (shared/api.ts,
// ImportResponse).

/** POST /api/import?mode=set with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string) {
	return request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';
const SKIPPED = (name: string) => ({ rows: 1, added: 0, updated: 0, unmatched: 1, unmatched_names: [name] });

test('2a.import.class.fewer-cells: a row with fewer cells than the header is skipped and listed', async (t) => {
	const server = await startServer(t);

	const reply = await post(server, `${HEAD}1,Inferno Titan\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, SKIPPED('Inferno Titan'));
	assert.deepEqual(snapshot(server), { rows: [], photos: {} }, 'nothing stored');
});

test('2a.import.class.missing-set-and-number: a row with an empty Edition and Collector Number is skipped and listed', async (t) => {
	const server = await startServer(t);

	const reply = await post(server, `${HEAD}1,Inferno Titan,,,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, SKIPPED('Inferno Titan'));
	assert.deepEqual(snapshot(server), { rows: [], photos: {} }, 'nothing stored');
});

test("2a.import.class.set-name-instead-of-code: a row with the set's name in Edition is skipped and listed", async (t) => {
	const server = await startServer(t);

	const reply = await post(server, `${HEAD}1,Inferno Titan,Magic 2011,146,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, SKIPPED('Inferno Titan'));
	assert.deepEqual(snapshot(server), { rows: [], photos: {} }, 'nothing stored');
});

test('2a.import.class.all-rows-unmatched: a file of unknown rows stores nothing and lists them', async (t) => {
	const server = await startServer(t);
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	const before = snapshot(server);

	const reply = await post(server, `${HEAD}1,Ghost,zzz,1,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, SKIPPED('Ghost'));
	assert.deepEqual(snapshot(server), before, 'the library unchanged');
});

test('2a.import.class.unmatched-names-capped: 61 unknown rows are all counted; their distinct names are listed, the first 50', async (t) => {
	const server = await startServer(t);
	const names = Array.from({ length: 60 }, (_, i) => `Unknown ${i}`);
	// The repeated name comes second, so that it falls among the first 50 and only distinct names keep it out.
	const lines = [names[0], ...names].map((name, i) => `1,${name},zzz,${i + 1},`);

	const reply = await post(server, `${HEAD}${lines.join('\n')}\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, {
		rows: 61,
		added: 0,
		updated: 0,
		unmatched: 61,
		unmatched_names: names.slice(0, 50),
	});
	assert.deepEqual(snapshot(server), { rows: [], photos: {} }, 'nothing stored');
});
