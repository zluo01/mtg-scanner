import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	addCard,
	photo,
	photos,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

/** POST /api/cards as the review's Add sends it: a new card id, the printing, foil, the photo. */
const add = (
	server: Server,
	scryfallId: string,
	foil: 0 | 1,
	jpeg: Uint8Array<ArrayBuffer>,
	cardId = randomUUID(),
) =>
	request(server, `/api/cards?card_id=${cardId}&scryfall_id=${scryfallId}&foil=${foil}`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

const stored = (server: Server, cardId: string) =>
	fs.readFileSync(path.join(server.dataDir, 'scans', `${cardId}.jpg`));

test('2a.cards.add.owned-same-foil: a scan of a printing owned in the same foil adds a copy to that card, newest, and keeps its photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const owner = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card;
	const sent = new Date().toISOString();

	const reply = await add(server, titan.scryfall_id, 0, fs.readFileSync(photo('single-zen-21.jpg')));

	assert.equal(reply.status, 201);
	assert.equal(reply.body.merged, true);
	assert.deepEqual([reply.body.card.card_id, reply.body.card.count], [owner.card_id, 2], 'the owning card');
	const [row, ...others] = rows(server);
	assert.deepEqual(
		[row?.card_id, row?.count, others.length],
		[owner.card_id, 2, 0],
		'one higher, no new row',
	);
	assert.ok(row!.created_at >= sent, `its added date is this scan's: ${row!.created_at}`);
	assert.deepEqual(photos(server), [`${owner.card_id}.jpg`]);
	assert.ok(
		stored(server, owner.card_id).equals(fs.readFileSync(photo('single-m11-146.jpg'))),
		'its photo unchanged',
	);
});

test('2a.cards.add.owned-other-foil: a scan of a printing owned in the other foil is a separate card with its own photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const plain = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card;
	const id = randomUUID();
	const jpeg = fs.readFileSync(photo('single-zen-21.jpg'));

	const reply = await add(server, titan.scryfall_id, 1, jpeg, id);

	assert.equal(reply.status, 201);
	assert.equal(reply.body.merged, false);
	const { card } = reply.body;
	assert.deepEqual([card.card_id, card.foil, card.count, card.has_photo], [id, true, 1, true]);
	assert.deepEqual(
		rows(server)
			.map((r) => [r.card_id, r.foil, r.count])
			.sort(),
		[
			[id, 1, 1],
			[plain.card_id, 0, 1],
		].sort(),
		'a foil row beside the non-foil one',
	);
	assert.ok(stored(server, id).equals(jpeg), 'its own photo');
	assert.ok(
		stored(server, plain.card_id).equals(fs.readFileSync(photo('single-m11-146.jpg'))),
		'the other keeps its',
	);
});

test('2a.cards.add.owned-both: with the printing owned in both foils, each scan folds into the card of its own foil', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const plain = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card;
	const foil = (await addCard(server, titan.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' })).card;
	const jpeg = fs.readFileSync(photo('single-neo-172.jpg'));
	const held = () =>
		rows(server)
			.map((r) => [r.card_id, r.foil, r.count])
			.sort();

	const first = await add(server, titan.scryfall_id, 0, jpeg);
	assert.deepEqual(
		[first.status, first.body.merged, first.body.card.card_id, first.body.card.count],
		[201, true, plain.card_id, 2],
		'foil=0 folds into the non-foil card',
	);
	assert.deepEqual(
		held(),
		[
			[plain.card_id, 0, 2],
			[foil.card_id, 1, 1],
		].sort(),
		'the foil card untouched',
	);

	const second = await add(server, titan.scryfall_id, 1, jpeg);
	assert.deepEqual(
		[second.status, second.body.merged, second.body.card.card_id, second.body.card.count],
		[201, true, foil.card_id, 2],
		'foil=1 folds into the foil card',
	);
	assert.deepEqual(
		held(),
		[
			[plain.card_id, 0, 2],
			[foil.card_id, 1, 2],
		].sort(),
		'the non-foil card untouched',
	);
	// Each card keeps its own photo (docs/overview.md, Data storage).
	assert.deepEqual(photos(server), [`${plain.card_id}.jpg`, `${foil.card_id}.jpg`].sort());
	assert.ok(stored(server, plain.card_id).equals(fs.readFileSync(photo('single-m11-146.jpg'))));
	assert.ok(stored(server, foil.card_id).equals(fs.readFileSync(photo('single-zen-21.jpg'))));
});
