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

// A foil flip that lands on a printing + foil already held folds into that card: counts add, it takes
// the newest added date and keeps its id, and it inherits the folded card's photo if it had none
// (Phase 5, one row per printing + foil; shared/api.ts, UpdateCardRequest).

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

const stored = (server: Server, cardId: string) =>
	fs.readFileSync(path.join(server.dataDir, 'scans', `${cardId}.jpg`));

test('2a.cards.update.fold-photo-into-photo: a foil flip onto the foil card folds into it: counts add, the newer added date, its own photo; the flipped card and its photo are gone', async (t) => {
	const server = await startServer(t);
	const kor = await printing('zen', '21');
	const foil = (await addCard(server, kor.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' })).card;
	// The card to flip: two copies, and the newer.
	await addCard(server, kor.scryfall_id, { cardId: 'kor-plain', photo: 'single-m11-146.jpg' });
	await addCard(server, kor.scryfall_id);
	const plain = rows(server).find((r) => r.card_id === 'kor-plain')!;
	assert.ok(plain.created_at > foil.created_at, 'the state: the card to flip is the newer');

	const reply = await put(server, 'kor-plain', { foil: true });

	assert.equal(reply.status, 200);
	const { card } = reply.body;
	assert.deepEqual(
		[card.card_id, card.foil, card.count, card.created_at],
		[foil.card_id, true, 3, plain.created_at],
		'the foil card, the copies added, the newer added date',
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[foil.card_id, 3]],
		'the flipped card is gone',
	);
	assert.deepEqual(photos(server), [`${foil.card_id}.jpg`], 'and its photo');
	assert.ok(
		stored(server, foil.card_id).equals(fs.readFileSync(photo('single-zen-21.jpg'))),
		'the foil card keeps its own photo',
	);
});

test('2a.cards.update.fold-photo-into-none: a scanned card folding into an imported one, which has no photo, gives it its photo', async (t) => {
	const server = await startServer(t);
	const wings = await printing('me2', '199');
	await importCards(server, 'Count,Name,Edition,Collector Number,Foil\n1,Wings of Aesthir,me2,199,\n');
	const imported = rows(server)[0]!.card_id;
	const scanned = (await addCard(server, wings.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' })).card
		.card_id;

	const reply = await put(server, scanned, { foil: false });

	assert.equal(reply.status, 200);
	assert.deepEqual(
		[reply.body.card.card_id, reply.body.card.has_photo],
		[imported, true],
		'the imported card, now with a photo',
	);
	assert.deepEqual(photos(server), [`${imported}.jpg`], 'under its own id; none left under the folded one');
	assert.ok(
		stored(server, imported).equals(fs.readFileSync(photo('single-zen-21.jpg'))),
		"the folded card's photo",
	);
});
