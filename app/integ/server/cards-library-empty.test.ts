import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request, startServer } from '../harness/server.ts';

test('2a.cards.library.empty: an empty library answers 200 with no cards', async (t) => {
	const server = await startServer(t); // the state: a new database and an empty photo folder

	const reply = await request(server, '/api/library');

	// Phase 5, REST API: GET /api/library -> { cards: CardEntry[] }.
	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { cards: [] });
});
