import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, printing, request, snapshot, startServer } from '../harness/server.ts';

/** 8 MiB, the cap on a CSV upload (README.md, API: "CSV at 8 MB"). */
const CAP = 8 * 1024 * 1024;

test('2a.import.limit.8MiB-plus-1: a file one byte over the cap is refused with an ErrorResponse and nothing is stored', async (t) => {
	const server = await startServer(t);
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	const before = snapshot(server);
	// A real file that, were it read, would add copies of the card already held.
	const head = 'Count,Name,Edition,Collector Number,Foil\n';
	const row = '1,Inferno Titan,m11,146,\n';
	const rows = row.repeat(Math.floor((CAP + 1 - head.length) / row.length));
	const body = Buffer.from(head + rows + '\n'.repeat(CAP + 1 - head.length - rows.length));
	assert.equal(body.length, CAP + 1);

	const reply = await request(server, '/api/import?mode=add', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body,
	});

	// Refused as the sender's mistake, a 4xx; a 5xx would be a fault of the server's (Phase 6,
	// Validation, row 1). Which 4xx is not stated.
	assert.ok(reply.status >= 400 && reply.status < 500, `refused with a 4xx, not ${reply.status}`);
	assert.deepEqual(Object.keys(reply.body).sort(), ['error', 'status']);
	assert.equal(typeof reply.body.error, 'string');
	assert.equal(reply.body.status, reply.status);
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});
