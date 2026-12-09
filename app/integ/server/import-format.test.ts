import assert from 'node:assert/strict';
import { test } from 'node:test';
import { printing, request, rows, type Server, startServer } from '../harness/server.ts';

// The file is read as RFC 4180 CSV: quoted fields, doubled quotes, LF or CRLF line ends, an optional
// byte-order mark, blank lines skipped (csv.ts, parseCsv).

/** POST /api/import?mode=set with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string) {
	return request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

/** What is stored: printing, foil and count of every row. */
const held = (server: Server) => rows(server).map((r) => [r.scryfall_id, r.foil, r.count]);

test('2a.import.class.header-bom: a file starting with a byte-order mark is read as if it had none', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	// The count is the header's first column, where the mark sits.
	const reply = await post(server, '﻿Count,Name,Edition,Collector Number,Foil\n3,Inferno Titan,m11,146,\n');

	assert.equal(reply.status, 200);
	assert.equal(reply.body.rows, 1);
	assert.deepEqual(held(server), [[titan.scryfall_id, 0, 3]], 'the row as written, count 3');
});

test('2a.import.class.header-quoted: a file with every field quoted, as Moxfield writes it, is read', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	const reply = await post(
		server,
		'"Count","Name","Edition","Collector Number","Foil"\n"3","Inferno Titan","m11","146",""\n',
	);

	assert.equal(reply.status, 200);
	assert.equal(reply.body.rows, 1);
	assert.deepEqual(held(server), [[titan.scryfall_id, 0, 3]], 'the row as written, count 3, not foil');
});

test('2a.import.class.crlf-blank-lines: CRLF line ends and blank lines: one row read, one card', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	const reply = await post(
		server,
		'Count,Name,Edition,Collector Number,Foil\r\n\r\n1,Inferno Titan,m11,146,\r\n\r\n\r\n',
	);

	assert.equal(reply.status, 200);
	assert.equal(reply.body.rows, 1, 'one row read');
	assert.deepEqual(held(server), [[titan.scryfall_id, 0, 1]]);
});
