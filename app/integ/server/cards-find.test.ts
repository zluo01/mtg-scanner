import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import sharp from 'sharp';
import { bounded, photo, printing, request, snapshot, startServer } from '../harness/server.ts';

// Phase 5, REST API: POST /api/find with the photo the page has shrunk; one card: the card cut out, a 488x680
// JPEG; none or several: how many (Phase 6, decision 30: one photo is one card). Nothing is stored.

test('2a.cards.find.scenes: a photo of one card answers its cut-out, a 488x680 JPEG that is identified as that card; the binder page answers that three cards were found and the empty table none; nothing stored', async (t) => {
	const server = await startServer(t);
	const before = snapshot(server);
	/** The find of a photo, its whole reply: the cut-out's bytes, or the JSON of how many. */
	const find = (file: string) =>
		bounded(
			`POST /api/find with ${file}`,
			fetch(`${server.url}/api/find`, {
				method: 'POST',
				headers: { 'content-type': 'image/jpeg' },
				body: fs.readFileSync(photo(file)),
			}).then(async (res) => ({
				status: res.status,
				type: res.headers.get('content-type'),
				body: Buffer.from(await res.arrayBuffer()),
			})),
		);

	for (const [file, set, number] of [
		['single-m11-146.jpg', 'm11', '146'],
		['single-zen-21.jpg', 'zen', '21'],
		['single-neo-172.jpg', 'neo', '172'],
	] as const) {
		const reply = await find(file);
		assert.deepEqual([reply.status, reply.type], [200, 'image/jpeg'], file);
		const { width, height, format } = await sharp(reply.body).metadata();
		assert.deepEqual([format, width, height], ['jpeg', 488, 680], `${file}: the card cut out`);
		const identified = await request(server, '/api/identify', {
			method: 'POST',
			headers: { 'content-type': 'image/jpeg' },
			body: reply.body,
		});
		assert.equal(identified.body.confidence, 'CONFIDENT', file);
		assert.equal(
			identified.body.candidates[0].scryfall_id,
			(await printing(set, number)).scryfall_id,
			`${file}: its own card`,
		);
	}
	for (const [file, found] of [
		['binder.jpg', 3],
		['empty.jpg', 0],
	] as const) {
		const reply = await find(file);
		assert.equal(reply.status, 200, file);
		assert.deepEqual(JSON.parse(reply.body.toString()), { found }, file);
	}
	assert.deepEqual(snapshot(server), before, 'no row and no photo stored');
});
