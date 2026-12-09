import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { photo, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.add.new-printing: 201, not merged, a new row named from the index, its photo stored under the card id', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = randomUUID();
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));

	const reply = await request(server, `/api/cards?card_id=${id}&scryfall_id=${titan.scryfall_id}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

	assert.equal(reply.status, 201);
	assert.equal(reply.body.merged, false);
	const { card } = reply.body;
	assert.deepEqual(
		[card.card_id, card.name, card.set_code, card.collector_number, card.foil, card.count, card.has_photo],
		[id, titan.name, titan.set_code, titan.collector_number, false, 1, true],
		'the requested card id, name, set and number from the index, count 1, a photo',
	);
	assert.deepEqual(
		rows(server).map((r) => [
			r.card_id,
			r.scryfall_id,
			r.name,
			r.set_code,
			r.collector_number,
			r.foil,
			r.count,
		]),
		[[id, titan.scryfall_id, titan.name, 'm11', '146', 0, 1]],
		'one new row',
	);
	// Compared with equals(): a failing deepEqual of two photos would print a diff of every byte.
	assert.ok(
		fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(jpeg),
		'the photo, as uploaded',
	);
});
