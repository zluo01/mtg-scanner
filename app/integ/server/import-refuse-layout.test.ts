import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import {
	addCard,
	importCards,
	printing,
	request,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

// A file that is not a Moxfield collection is refused with a message and nothing is stored (Phase 6,
// open decision 21: what the app does is the expectation): one without the columns a Moxfield file has.

const NOT_MOXFIELD = {
	error: 'Not a Moxfield collection CSV: it needs Name, Edition and Collector Number columns',
	status: 400,
};

/** A library holding m11 146 (a scan with its photo) and zen 21 x2 (imported). */
async function library(t: TestContext): Promise<Server> {
	const server = await startServer(t);
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	await importCards(server, 'Count,Name,Edition,Collector Number,Foil\n2,Kor Outfitter,zen,21,\n');
	return server;
}

/** POST /api/import as the app sends it (Settings: `text/csv`, the mode in the address). */
function post(server: Server, body: string, mode = 'set') {
	return request(server, `/api/import?mode=${mode}`, {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body,
	});
}

/** The app's own full CSV, as Settings downloads it. */
async function fullExport(server: Server): Promise<string> {
	const reply = await request(server, '/api/export');
	assert.equal(reply.status, 200);
	return reply.body;
}

test("2a.import.refuse.full-export-layout: the app's full export of another library, into an empty one, is a 400 naming the Moxfield columns, and nothing is stored", async (t) => {
	const file = await fullExport(await library(t));
	const empty = await startServer(t);

	const reply = await post(empty, file);

	assert.deepEqual([reply.status, reply.body], [400, NOT_MOXFIELD]);
	assert.deepEqual(snapshot(empty), { rows: [], photos: {} }, 'nothing stored');
});

// Each file names a card held, in add mode, so that a file read in spite of its header would show.

test('2a.import.refuse.missing-name-column: a header without Name is a 400 naming the Moxfield columns, and nothing is stored', async (t) => {
	const server = await library(t);
	const before = snapshot(server);

	const reply = await post(server, 'Count,Edition,Collector Number\n2,m11,146\n', 'add');

	assert.deepEqual([reply.status, reply.body], [400, NOT_MOXFIELD]);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});

test('2a.import.refuse.missing-edition-column: a header without Edition is a 400 naming the Moxfield columns, and nothing is stored', async (t) => {
	const server = await library(t);
	const before = snapshot(server);

	const reply = await post(server, 'Count,Name,Collector Number\n2,Inferno Titan,146\n', 'add');

	assert.deepEqual([reply.status, reply.body], [400, NOT_MOXFIELD]);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});

test('2a.import.refuse.missing-number-column: a header without Collector Number is a 400 naming the Moxfield columns, and nothing is stored', async (t) => {
	const server = await library(t);
	const before = snapshot(server);

	const reply = await post(server, 'Count,Name,Edition\n2,Inferno Titan,m11\n', 'add');

	assert.deepEqual([reply.status, reply.body], [400, NOT_MOXFIELD]);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});
