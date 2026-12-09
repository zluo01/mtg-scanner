import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { TRAINING } from '../harness/config.ts';
import { printing, request, type Server, startServer } from '../harness/server.ts';

/** A printing's Scryfall reference image: 488x680, the size the browser's rectified crop has. */
const reference = (set: string, number: string) =>
	fs.readFileSync(path.join(TRAINING, '_data/scryfall/images', `${set}-${number}.jpg`));

const identify = (server: Server, jpeg: Uint8Array<ArrayBuffer>) =>
	request(server, '/api/identify', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: jpeg });

test('2a.cards.identify.rectified-reference: a rectified card answers 200 CONFIDENT with its own printing first', async (t) => {
	const server = await startServer(t);
	for (const [set, number] of [
		['m11', '146'],
		['zen', '21'],
		['neo', '172'],
		['me2', '199'],
	] as const) {
		const reply = await identify(server, reference(set, number));

		assert.equal(reply.status, 200, `${set} ${number}`);
		// Phase 5, Scan decision: a best similarity of 0.70 or more is CONFIDENT.
		assert.ok(reply.body.similarity >= 0.7, `${set} ${number}: a strong match, ${reply.body.similarity}`);
		assert.equal(reply.body.confidence, 'CONFIDENT', `${set} ${number}`);
		assert.equal(
			reply.body.candidates[0].scryfall_id,
			(await printing(set, number)).scryfall_id,
			`${set} ${number}`,
		);
	}
});

test('2a.cards.identify.upside-down: a card upside down is retried rotated and still answers its own printing', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const upsideDown = new Uint8Array(await sharp(reference('m11', '146')).rotate(180).jpeg().toBuffer());

	const reply = await identify(server, upsideDown);

	assert.equal(reply.status, 200);
	assert.equal(
		reply.body.candidates[0].scryfall_id,
		titan.scryfall_id,
		'the right printing, the better orientation',
	);
});
