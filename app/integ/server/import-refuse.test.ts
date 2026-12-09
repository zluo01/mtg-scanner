import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { addCard, printing, request, type Server, snapshot, startServer } from '../harness/server.ts';

// A file that is not a Moxfield collection is refused with a message and nothing is stored (Phase 6,
// open decision 21: what the app does is the expectation). The state: a library holding m11 146.

async function holdingTitan(t: TestContext): Promise<Server> {
	const server = await startServer(t);
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	return server;
}

/** POST /api/import as the app sends it (Settings: `text/csv`, the mode in the address). */
function post(server: Server, body: BodyInit) {
	return request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body,
	});
}

test('2a.import.refuse.body-empty: an empty body is a 400 "Empty file" and nothing is stored', async (t) => {
	const server = await holdingTitan(t);
	const before = snapshot(server);

	const reply = await post(server, '');

	assert.deepEqual([reply.status, reply.body], [400, { error: 'Empty file', status: 400 }]);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});

test('2a.import.refuse.body-whitespace: a body of spaces, tabs and line ends is a 400 "Empty file" and nothing is stored', async (t) => {
	const server = await holdingTitan(t);
	const before = snapshot(server);

	const reply = await post(server, ' \n\r\n\t \n');

	assert.deepEqual([reply.status, reply.body], [400, { error: 'Empty file', status: 400 }]);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});

const NOT_MOXFIELD = {
	error: 'Not a Moxfield collection CSV: it needs Name, Edition and Collector Number columns',
	status: 400,
};

test('2a.import.refuse.not-csv-json: a JSON document is a 400 naming the columns a Moxfield file needs, and nothing is stored', async (t) => {
	const server = await holdingTitan(t);
	const before = snapshot(server);

	const reply = await post(server, '{"cards":[{"name":"Inferno Titan"}]}');

	assert.deepEqual([reply.status, reply.body], [400, NOT_MOXFIELD]);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});

test('2a.import.refuse.not-csv-binary: binary bytes are a 400 naming the columns a Moxfield file needs, and nothing is stored', async (t) => {
	const server = await holdingTitan(t);
	const before = snapshot(server);

	// The start of a JPEG, with a line end among the bytes.
	const reply = await post(
		server,
		Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x02, 0x03, 0x0a, 0xff]),
	);

	assert.deepEqual([reply.status, reply.body], [400, NOT_MOXFIELD]);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});
