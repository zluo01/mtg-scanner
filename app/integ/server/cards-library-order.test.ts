import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import {
	addCard,
	importCards,
	library,
	photo,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

/** The card ids in the order /api/library lists them. */
const listed = async (server: Server) => (await library(server)).map((c) => c.card_id);

test('2a.cards.library.equal-added-dates: three cards imported in one file without dates are listed together between the newer and the older card, in any order among themselves', async (t) => {
	const server = await startServer(t);
	const older = (await addCard(server, (await printing('m11', '146')).scryfall_id)).card.card_id;
	await importCards(
		server,
		'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n1,Wings of Aesthir,me2,199\n1,Forest,5ed,446\n',
	);
	const newer = (await addCard(server, (await printing('neo', '172')).scryfall_id)).card.card_id;
	const imported = rows(server).filter((r) => r.card_id !== older && r.card_id !== newer);
	assert.equal(
		new Set(imported.map((r) => r.created_at)).size,
		1,
		'the state: the three share one added date',
	);

	const reply = await request(server, '/api/library');

	assert.equal(reply.status, 200);
	const ids: string[] = reply.body.cards.map((c: { card_id: string }) => c.card_id);
	assert.equal(ids.length, 5);
	assert.equal(ids[0], newer, 'newest first');
	// Phase 6, open decision 10: the order within such a batch does not matter.
	assert.deepEqual(ids.slice(1, 4).sort(), imported.map((r) => r.card_id).sort(), 'the three together');
	assert.equal(ids[4], older, 'the older card last');
});

test('2a.cards.library.fold-moves-to-top: a scan that folds into the oldest card brings that card to the top of the list', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const oldest = (await addCard(server, titan.scryfall_id)).card.card_id;
	for (const [set, number] of [
		['zen', '21'],
		['me2', '199'],
	] as const) {
		await addCard(server, (await printing(set, number)).scryfall_id);
	}
	const before = await listed(server);
	assert.equal(before.at(-1), oldest, 'the state: the oldest card holds m11 146');

	const added = await request(
		server,
		`/api/cards?card_id=${randomUUID()}&scryfall_id=${titan.scryfall_id}&foil=0`,
		{
			method: 'POST',
			headers: { 'content-type': 'image/jpeg' },
			body: fs.readFileSync(photo('single-m11-146.jpg')),
		},
	);
	assert.deepEqual([added.status, added.body.card?.card_id], [201, oldest], 'the scan folded into it');

	const reply = await request(server, '/api/library');

	// Phase 5, one row per printing + foil: the survivor takes the newest added date, so it sorts as
	// recently added.
	assert.equal(reply.status, 200);
	assert.deepEqual(
		reply.body.cards.map((c: { card_id: string }) => c.card_id),
		[oldest, ...before.slice(0, -1)],
		'the card that gained the copy first, the others as they were',
	);
});

test('2a.cards.library.update-keeps-place: a copy more on the older of two cards leaves it where it was in the list, its added date unchanged', async (t) => {
	const server = await startServer(t);
	const older = (await addCard(server, (await printing('m11', '146')).scryfall_id)).card;
	const newer = (await addCard(server, (await printing('zen', '21')).scryfall_id)).card;

	// Phase 6, open decision 12: plus sends the change, never a total.
	const changed = await request(server, `/api/cards/${older.card_id}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ count_change: 1 }),
	});
	assert.equal(changed.status, 200);

	const reply = await request(server, '/api/library');

	// app.ts, parseUpdateRequest: a client's update carries no `created_at`; only folds and imports move it.
	assert.equal(reply.status, 200);
	assert.deepEqual(
		reply.body.cards.map((c: { card_id: string; count: number; created_at: string }) => [
			c.card_id,
			c.count,
			c.created_at,
		]),
		[
			[newer.card_id, 1, newer.created_at],
			[older.card_id, 2, older.created_at],
		],
	);
});
