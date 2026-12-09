import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, printing, request, rows, type Server, startServer } from '../harness/server.ts';

// A row is matched by set code and collector number alone, and the card takes the printing's canonical
// name (moxfield.ts, header; Phase 5, Experiment 5: no name heuristics). A renumbered printing is found
// under every number it has had (metadata.ts, CardCatalog), and rows of one printing + foil are summed
// into one card (moxfield.ts, header). Rows hold a two-faced card's front face (app.ts, export).

/** POST /api/import?mode=set with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string) {
	return request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';

test('2a.import.class.renumbered-old-number: unk 20240802, the older number of a renumbered printing, is matched to that printing', async (t) => {
	const server = await startServer(t);
	const general = await printing('unk', '20240802');
	const numbers = (await indexOf()).byId.get(general.scryfall_id)!.map((p) => p.collector_number);
	assert.deepEqual(numbers.sort(), ['20240802', 'MZ05a'], 'the printing has had two numbers');

	const reply = await post(server, `${HEAD}1,The Convincing General,unk,20240802,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.count]),
		[[general.scryfall_id, 1]],
	);
});

test('2a.import.class.renumbered-both-numbers: one printing under both of its numbers in one file is one card holding both copies', async (t) => {
	const server = await startServer(t);
	const general = await printing('unk', '20240802');

	const reply = await post(
		server,
		`${HEAD}1,The Convincing General,unk,20240802,\n1,The Convincing General,unk,MZ05a,\n`,
	);

	assert.equal(reply.status, 200);
	assert.deepEqual([reply.body.rows, reply.body.added, reply.body.unmatched], [2, 1, 0]);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.count]),
		[[general.scryfall_id, 2]],
		'one card, two copies',
	);
});

test('2a.import.class.two-faced-full-name: "Front // Back" is matched by set and number, and the card holds the front face\'s name', async (t) => {
	const server = await startServer(t);
	const azusa = await printing('neo', '172');
	const faces = (await indexOf()).byId.get(azusa.scryfall_id)!.map((p) => p.name);
	assert.equal(faces.length, 2, 'the index names each face on a row of its own, the front first');

	const reply = await post(server, `${HEAD}1,${faces.join(' // ')},neo,172,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.name, r.count]),
		[[azusa.scryfall_id, faces[0], 1]],
	);
});

test("2a.import.class.wrong-name-right-number: a name not of that set and number is matched by set and number alone, and the card takes the printing's name", async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	const reply = await post(server, `${HEAD}1,Lightning Bolt,m11,146,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.name, r.count]),
		[[titan.scryfall_id, 'Inferno Titan', 1]],
	);
});
