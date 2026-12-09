import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { TRAINING } from '../harness/config.ts';
import { photo, request, type Server, startServer } from '../harness/server.ts';

const identify = (server: Server, body: Uint8Array<ArrayBuffer>) =>
	request(server, '/api/identify', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body });

// Phase 6, open decision 30: one photo is one card, so a device sends one identify per photo, and two devices
// may send two at the same moment.
test('2a.cards.identify.concurrent: two different photos sent at once, as two devices send them, are each answered as that photo is alone', async (t) => {
	const server = await startServer(t);
	// Three phone photos of a card, each of which takes two passes, and three rectified cards, one of
	// them upside down so that the answer of its rotated pass is the one used.
	const reference = (name: string) => fs.readFileSync(path.join(TRAINING, '_data/scryfall/images', name));
	const photos = [
		fs.readFileSync(photo('single-m11-146.jpg')),
		fs.readFileSync(photo('single-zen-21.jpg')),
		fs.readFileSync(photo('single-neo-172.jpg')),
		new Uint8Array(await sharp(reference('m11-146.jpg')).rotate(180).jpeg().toBuffer()),
		reference('zen-21.jpg'),
		reference('neo-172.jpg'),
	];
	const alone = [];
	for (const body of photos) alone.push(await identify(server, body));
	assert.deepEqual(
		alone.map((r) => r.status),
		photos.map(() => 200),
	);
	// The state: some take two passes. Phase 5: a best hit below 0.90 is embedded again rotated.
	assert.ok(alone.filter((r) => r.body.similarity < 0.9).length >= 2, 'two-pass photos among them');

	// The answers of two photos sent at the same time must not cross: a few rounds of the six, two by two.
	for (let round = 0; round < 5; round++) {
		for (let i = 0; i < photos.length; i += 2) {
			const pair = await Promise.all([i, i + 1].map((j) => identify(server, photos[j]!)));

			for (const [k, reply] of pair.entries()) {
				assert.equal(reply.status, 200, `round ${round}, photo ${i + k}`);
				assert.deepEqual(
					reply.body,
					alone[i + k]!.body,
					`round ${round}, photo ${i + k}: the answer it gets alone`,
				);
			}
		}
	}
});
