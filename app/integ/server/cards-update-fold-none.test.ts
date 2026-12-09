import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	addCard,
	importCards,
	photo,
	photos,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

// A foil flip that lands on a printing + foil already held folds into that card: counts add, and the
// survivor keeps its photo (Phase 5, one row per printing + foil; shared/api.ts, UpdateCardRequest).

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

test('2a.cards.update.fold-none-into-photo: an imported card folding into a scanned one adds its copies; the scanned card keeps its photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const scanned = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card.card_id;
	await importCards(server, 'Count,Name,Edition,Collector Number,Foil\n2,Inferno Titan,m11,146,foil\n');
	const imported = rows(server).find((r) => r.foil === 1)!.card_id;

	const reply = await put(server, imported, { foil: false });

	assert.equal(reply.status, 200);
	const { card } = reply.body;
	assert.deepEqual(
		[card.card_id, card.count, card.has_photo],
		[scanned, 3, true],
		'the scanned card, the copies added',
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[scanned, 3]],
	);
	assert.deepEqual(photos(server), [`${scanned}.jpg`]);
	assert.ok(
		fs
			.readFileSync(path.join(server.dataDir, 'scans', `${scanned}.jpg`))
			.equals(fs.readFileSync(photo('single-m11-146.jpg'))),
		'its own photo',
	);
});

test('2a.cards.update.fold-none-into-none: of two imported cards of one printing, a foil flip folds one into the other: counts add, still no photo', async (t) => {
	const server = await startServer(t);
	await importCards(
		server,
		'Count,Name,Edition,Collector Number,Foil\n1,Forest,5ed,446,\n2,Forest,5ed,446,foil\n',
	);
	const plain = rows(server).find((r) => r.foil === 0)!.card_id;
	const foil = rows(server).find((r) => r.foil === 1)!.card_id;

	const reply = await put(server, foil, { foil: false });

	assert.equal(reply.status, 200);
	const { card } = reply.body;
	assert.deepEqual(
		[card.card_id, card.count, card.has_photo],
		[plain, 3, false],
		'folded into the card not foil',
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[plain, 3]],
	);
	assert.deepEqual(photos(server), [], 'no photo');
});
