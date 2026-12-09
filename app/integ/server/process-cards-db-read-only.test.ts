import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { addCard, importCards, photo, printing, request, snapshot, startServer } from '../harness/server.ts';

test('2a.process.cards.write-db-read-only: on a library the server can only read, a count change and a scan each answer an error in the JSON error shape, and the scan leaves neither row nor photo', async (t) => {
	const [titan, wings] = await Promise.all([printing('m11', '146'), printing('me2', '199')]);
	// A library written and closed cleanly, then its database made read-only: what a library first
	// served by another user (under sudo) is to its owner. The folder stays writable.
	const first = await startServer(t);
	await addCard(first, titan.scryfall_id, { cardId: 'cur-titan' });
	await importCards(first, 'Count,Name,Edition,Collector Number\n2,Kor Outfitter,zen,21\n');
	await first.stop();
	fs.chmodSync(path.join(first.dataDir, 'cards.db'), 0o444);
	const server = await startServer(t, { dataDir: first.dataDir });
	const before = snapshot(server);

	// A copy more, as the card detail's plus sends it (Phase 6, open decision 12).
	const count = await request(server, '/api/cards/cur-titan', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ count_change: 1 }),
	});
	const scan = await request(server, `/api/cards?card_id=new-wings&scryfall_id=${wings.scryfall_id}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo('single-zen-21.jpg')),
	});

	// README.md, API: errors are JSON { error, status }.
	for (const [what, reply] of [
		['the count change', count],
		['the scan', scan],
	] as const) {
		assert.ok(reply.status >= 400, `${what}: refused, ${reply.status}`);
		assert.deepEqual(
			[typeof reply.body.error, reply.body.status],
			['string', reply.status],
			`${what}: the JSON error shape`,
		);
	}
	// docs/overview.md, Data storage: if the row then cannot be added, the photo is removed again.
	assert.deepEqual(snapshot(server), before, 'the card as it was; no new row, no photo left behind');
});
