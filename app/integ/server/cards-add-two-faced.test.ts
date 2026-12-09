import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { indexOf, photo, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.add.two-faced-name: a card whose faces are separate index rows is stored under its front face', async (t) => {
	const server = await startServer(t);
	const delver = await printing('isd', '51');
	// The state: Delver of Secrets' two faces are two rows of the index.
	assert.deepEqual(
		(await indexOf()).byId
			.get(delver.scryfall_id)!
			.map((p) => p.name)
			.sort(),
		['Delver of Secrets', 'Insectile Aberration'],
	);
	const id = randomUUID();

	const reply = await request(server, `/api/cards?card_id=${id}&scryfall_id=${delver.scryfall_id}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo('single-m11-146.jpg')),
	});

	assert.equal(reply.status, 201);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.name]),
		[[id, 'Delver of Secrets']],
		'the front face',
	);
});
