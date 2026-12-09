import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { importCards, photo, photos, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.add.concurrent-with-fold-of-holder: a scan and a foil flip that folds the card it targets end as if one ran first', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));
	const photoOf = (cardId: string) => fs.readFileSync(path.join(server.dataDir, 'scans', `${cardId}.jpg`));
	for (let run = 0; run < 20; run++) {
		// Imported in both foils, without photos.
		await importCards(
			server,
			'Count,Name,Edition,Collector Number,Foil\n1,Inferno Titan,m11,146,\n1,Inferno Titan,m11,146,foil\n',
		);
		const plain = rows(server).find((r) => r.foil === 0)!.card_id;
		const foil = rows(server).find((r) => r.foil === 1)!.card_id;
		const id = randomUUID();

		// Sent at once, the flip lands while the scan writes its photo under the non-foil card, between
		// the scan's lookup of that card and its upsert (seen in a trace of the server).
		const [added, flipped] = await Promise.all([
			request(server, `/api/cards?card_id=${id}&scryfall_id=${titan.scryfall_id}&foil=0`, {
				method: 'POST',
				headers: { 'content-type': 'image/jpeg' },
				body: jpeg,
			}),
			request(server, `/api/cards/${plain}`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ foil: true }),
			}),
		]);

		// Phase 5: one row per printing + foil, whatever else is writing; as if one ran before the other.
		assert.deepEqual([added.status, flipped.status], [201, 200]);
		const held = rows(server)
			.map((r) => [r.card_id, r.foil, r.count])
			.sort();
		if (added.body.merged) {
			// The scan first: it folded into the non-foil card, which then folded into the foil one.
			assert.deepEqual(held, [[foil, 1, 3]], 'the scan first: one foil card with every copy');
			assert.deepEqual(photos(server), [`${foil}.jpg`]);
			assert.ok(photoOf(foil).equals(jpeg), 'the scan first: the photo followed the copies');
		} else {
			assert.deepEqual(
				held,
				[
					[foil, 1, 2],
					[id, 0, 1],
				].sort(),
				'the flip first: the folded card, and the scan a new card',
			);
			assert.deepEqual(photos(server), [`${id}.jpg`]);
			assert.ok(photoOf(id).equals(jpeg), 'the flip first: the new card has the scan’s photo');
		}
		for (const r of rows(server)) await request(server, `/api/cards/${r.card_id}`, { method: 'DELETE' });
	}
});
