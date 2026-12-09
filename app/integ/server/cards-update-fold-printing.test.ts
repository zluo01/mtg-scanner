import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.update.fold-printing-change: a corrected printing that lands on a card already held folds into it: the copies added, the newer added date', async (t) => {
	const server = await startServer(t);
	const [titan, wings] = await Promise.all([printing('m11', '146'), printing('me2', '199')]);
	const held = (await addCard(server, titan.scryfall_id)).card;
	const scanned = (await addCard(server, wings.scryfall_id, { photo: 'single-zen-21.jpg' })).card;
	assert.ok(scanned.created_at > held.created_at, 'the state: the card to correct is the newer');

	// What "Wrong card?" sends: the printing with its labels.
	const reply = await request(server, `/api/cards/${scanned.card_id}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			scryfall_id: titan.scryfall_id,
			name: titan.name,
			set_code: titan.set_code,
			collector_number: titan.collector_number,
		}),
	});

	// Phase 5, one row per printing + foil: a corrected printing that would land on a card already held
	// folds into it; the survivor takes the newest added date.
	assert.equal(reply.status, 200);
	const { card } = reply.body;
	assert.deepEqual(
		[card.card_id, card.scryfall_id, card.count, card.created_at],
		[held.card_id, titan.scryfall_id, 2, scanned.created_at],
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.count]),
		[[held.card_id, 2]],
		'the corrected card is gone',
	);
});
