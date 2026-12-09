import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Reply, request, startServer } from '../harness/server.ts';

// Phase 5, REST API: GET /api/export?format=full|moxfield answers a text/csv attachment; full (the
// default) is the app's layout, moxfield is Moxfield's.

/** A text/csv attachment; its lines. */
function csvLines(reply: Reply): string[] {
	assert.equal(reply.status, 200);
	assert.match(reply.headers.get('content-type') ?? '', /^text\/csv(;|$)/);
	assert.match(reply.headers.get('content-disposition') ?? '', /^attachment(;|$)/);
	return reply.body.split(/\r?\n/).filter((line: string) => line !== '');
}

test('2a.export.full.empty: an empty library exports a text/csv attachment holding the header row only', async (t) => {
	const server = await startServer(t);

	const lines = csvLines(await request(server, '/api/export?format=full'));

	assert.equal(lines.length, 1, `the header alone: ${JSON.stringify(lines)}`);
	// The columns of the app's layout (csv.ts): the card, its printing's attributes (README.md: "the
	// app's full CSV with rarity, colours, mana value and ids") and the ids.
	const columns = lines[0]!.split(',');
	for (const column of [
		'name',
		'set_code',
		'collector_number',
		'rarity',
		'colors',
		'mana_value',
		'foil',
		'count',
		'scryfall_id',
		'card_id',
	]) {
		assert.ok(columns.includes(column), `the header names ${column}: ${lines[0]}`);
	}
});

test("2a.export.moxfield.empty: an empty library exports a text/csv attachment holding Moxfield's header only, every field quoted", async (t) => {
	const server = await startServer(t);

	const lines = csvLines(await request(server, '/api/export?format=moxfield'));

	// Moxfield's own collection export header, byte for byte (Phase 5, Experiment 5; csv.ts: Moxfield's
	// columns in its order, every field quoted).
	assert.deepEqual(lines, [
		'"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"',
	]);
});
