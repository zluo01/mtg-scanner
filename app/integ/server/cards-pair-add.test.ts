import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { addCard, photo, printing, request, type Server, startServer } from '../harness/server.ts';

// One row per printing + foil (Phase 5): a scan of a printing + foil already held folds into that
// card; any other is a new card. A change moves a card to its new printing + foil.

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

/** POST /api/cards as the review's Add sends it: a new card id, the printing, foil, the photo. */
const add = (server: Server, scryfallId: string, foil: 0 | 1, cardId = randomUUID()) =>
	request(server, `/api/cards?card_id=${cardId}&scryfall_id=${scryfallId}&foil=${foil}`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo('single-zen-21.jpg')),
	});

test('2a.cards.pair.update-foil-then-add: after a card is flipped to foil, a scan of its printing not foil makes a new card and a foil scan folds into it', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = (await addCard(server, titan.scryfall_id)).card.card_id;
	assert.equal((await put(server, id, { foil: true })).status, 200);
	const newId = randomUUID();

	const plain = await add(server, titan.scryfall_id, 0, newId);
	const foil = await add(server, titan.scryfall_id, 1);

	assert.deepEqual(
		[plain.status, plain.body.merged, plain.body.card?.card_id, plain.body.card?.foil],
		[201, false, newId, false],
		'a new card, not foil',
	);
	assert.deepEqual(
		[foil.status, foil.body.merged, foil.body.card?.card_id, foil.body.card?.count],
		[201, true, id, 2],
		'folded into the flipped card',
	);
});

test('2a.cards.pair.update-printing-then-add: after a card is given another printing, a scan of its old printing makes a new card and a scan of the new one folds into it', async (t) => {
	const server = await startServer(t);
	const [kor, azusa] = await Promise.all([printing('zen', '21'), printing('neo', '172')]);
	const id = (await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' })).card.card_id;
	// What "Wrong card?" sends: the printing with its labels.
	const changed = await put(server, id, {
		scryfall_id: azusa.scryfall_id,
		name: azusa.name,
		set_code: azusa.set_code,
		collector_number: azusa.collector_number,
	});
	assert.equal(changed.status, 200);
	const newId = randomUUID();

	const old = await add(server, kor.scryfall_id, 0, newId);
	const current = await add(server, azusa.scryfall_id, 0);

	assert.deepEqual(
		[old.status, old.body.merged, old.body.card?.card_id, old.body.card?.scryfall_id],
		[201, false, newId, kor.scryfall_id],
		'zen 21 is a new card again',
	);
	assert.deepEqual(
		[current.status, current.body.merged, current.body.card?.card_id, current.body.card?.count],
		[201, true, id, 2],
		'neo 172 folds into the changed card',
	);
});
