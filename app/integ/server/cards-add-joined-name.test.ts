import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { indexOf, photo, printing, request, rows, startServer } from '../harness/server.ts';

// An Adventure card is printed on one side and is one row of the index, whose name is both of its
// names joined by " // ". A scan of it is stored under that row's whole name (shared/api.ts, POST
// /api/cards: "its name, set and number come from there"; search.ts header: "the row
// `CardCatalog.get` returns and a scan stores").
const NAME = "Obyra's Attendants // Desperate Parry";

test('2a.cards.add.joined-name: a card that is one index row named "A // B" is stored under that whole name', async (t) => {
	const server = await startServer(t);
	const obyra = await printing('woe', '63');
	// The state: the index holds woe 63 as one row, named with both names joined.
	assert.deepEqual(
		(await indexOf()).byId.get(obyra.scryfall_id)!.map((p) => p.name),
		[NAME],
	);
	const id = randomUUID();

	const reply = await request(server, `/api/cards?card_id=${id}&scryfall_id=${obyra.scryfall_id}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo('single-m11-146.jpg')),
	});

	assert.equal(reply.status, 201);
	assert.equal(reply.body.card.name, NAME, 'the reply names the card by the whole name');
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.name]),
		[[id, NAME]],
		'stored under the whole name',
	);
});
