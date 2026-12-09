import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { type Reply, request, startServer } from '../harness/server.ts';

// shared/api.ts, ErrorResponse: "Every non-2xx response from /api/* has this shape", { error, status };
// README.md, API: "Errors are JSON { error, status }".

/** A non-2xx reply whose body is an ErrorResponse: exactly `error` (text) and `status` (the reply's). */
function assertErrorResponse(reply: Reply, what: string): void {
	assert.ok(reply.status < 200 || reply.status >= 300, `${what}: not a 2xx (${reply.status})`);
	assert.equal(typeof reply.body, 'object', `${what}: a JSON body`);
	assert.deepEqual(Object.keys(reply.body).sort(), ['error', 'status'], what);
	assert.deepEqual([typeof reply.body.error, reply.body.status], ['string', reply.status], what);
}

test('2a.api.unknown-path: an address under /api/ that is no endpoint, with or without a file extension, answers an ErrorResponse', async (t) => {
	const server = await startServer(t);
	for (const target of ['/api/nope', '/api/nope.json']) {
		assertErrorResponse(await request(server, target), target);
	}
});

test('2a.api.internal-error-shape: an unexpected server error (the database locked by another writer) answers an ErrorResponse with no stack trace in it', async (t) => {
	const server = await startServer(t);
	const other = new DatabaseSync(path.join(server.dataDir, 'cards.db'));
	other.exec('BEGIN IMMEDIATE');

	const reply = await request(server, '/api/import?mode=add', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n',
	}).finally(() => {
		other.exec('ROLLBACK');
		other.close();
	});

	assertErrorResponse(reply, 'the import');
	// A stack trace is its frames ("    at fn (file:line:column)") and the source files they name.
	assert.doesNotMatch(reply.body.error, /^\s*at\s|\.ts:\d+|node:internal/m, 'no stack trace');
});
