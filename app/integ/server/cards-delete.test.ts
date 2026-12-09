import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	addCard,
	importCards,
	photos,
	printing,
	raw,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

const del = (server: Server, cardId: string) => request(server, `/api/cards/${cardId}`, { method: 'DELETE' });

test('2a.cards.delete.with-photo: deleting a scanned card answers 200 { success: true }; the card and its photo are gone', async (t) => {
	const server = await startServer(t);
	const id = (await addCard(server, (await printing('m11', '146')).scryfall_id)).card.card_id;

	const reply = await del(server, id);

	// Phase 5, REST API; library.ts: "Remove a card and its photo".
	assert.deepEqual([reply.status, reply.body], [200, { success: true }]);
	// Gone; which status each request is answered with is not stated.
	const card = await request(server, `/api/cards/${id}`);
	const scan = await raw(server, `GET /scans/${id}.jpg HTTP/1.1`);
	assert.ok(card.status < 200 || card.status >= 300, `the card is gone: not a 2xx (${card.status})`);
	assert.ok(scan.status < 200 || scan.status >= 300, `its photo is not served: not a 2xx (${scan.status})`);
	assert.deepEqual([rows(server), photos(server)], [[], []], 'neither is stored');
});

test('2a.cards.delete.imported: deleting an imported card, which has no photo, answers 200 { success: true }; the card is gone', async (t) => {
	const server = await startServer(t);
	await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
	const id = rows(server)[0]!.card_id;

	const reply = await del(server, id);

	assert.deepEqual([reply.status, reply.body], [200, { success: true }]);
	assert.deepEqual(rows(server), [], 'the card is gone');
});

test('2a.cards.delete.many-copies: deleting a card of three copies removes the whole card, every copy', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = (await addCard(server, titan.scryfall_id)).card.card_id;
	await addCard(server, titan.scryfall_id);
	await addCard(server, titan.scryfall_id);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[id, 3]],
		'the state: three copies',
	);

	const reply = await del(server, id);

	// Phase 5, Checklist: per-copy deletes were removed; a delete takes the card.
	assert.deepEqual([reply.status, reply.body], [200, { success: true }]);
	assert.deepEqual(
		rows(server).filter((r) => r.scryfall_id === titan.scryfall_id && r.foil === 0),
		[],
		'no copy of the printing left',
	);
});
