/**
 * Request body limits: 12 MiB for a scan photo (found, identified or added), 64 KiB for a JSON update, 8 MiB
 * for an import file.
 */
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { test } from 'node:test';
import sharp from 'sharp';
import type { ImportResponse } from '../../shared/api.ts';
import { harness } from './http-harness.ts';

const SCAN_LIMIT = 12 * 1024 * 1024;
const JSON_LIMIT = 64 * 1024;
const CSV_LIMIT = 8 * 1024 * 1024;

/** A 413 is JSON in the same `{ error, status }` shape as every other API error. */
async function assertTooLarge(res: Response, what: string): Promise<void> {
	assert.equal(res.status, 413, what);
	const body = (await res.json()) as Record<string, unknown>;
	assert.deepEqual(Object.keys(body).sort(), ['error', 'status'], what);
	assert.equal(body.status, 413, what);
	assert.ok(typeof body.error === 'string' && body.error !== '', what);
}

test('a scan photo may be 12 MiB; one byte more is a 413 and nothing is stored', async () => {
	const h = await harness();
	try {
		const atLimit = new Uint8Array(SCAN_LIMIT);
		const tooBig = new Uint8Array(SCAN_LIMIT + 1);

		assert.equal((await h.find(atLimit)).status, 200);
		await assertTooLarge(await h.find(tooBig), 'find, streamed body');
		assert.equal((await h.identify(atLimit)).status, 200);
		await assertTooLarge(await h.identify(tooBig), 'identify, streamed body');
		// The same body with its length declared up front, as a browser sends it.
		await assertTooLarge(
			await h.app.request('/api/identify', {
				method: 'POST',
				body: tooBig,
				headers: { 'content-type': 'image/jpeg', 'content-length': String(tooBig.byteLength) },
			}),
			'identify, declared content-length',
		);

		// A real photo over the cap: a JPEG of noise, 3000 pixels a side.
		const raw = Buffer.alloc(3000 * 3000 * 3);
		for (let i = 0, seed = 1; i < raw.length; i++) {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			raw[i] = seed >> 16;
		}
		const photo = await sharp(raw, { raw: { width: 3000, height: 3000, channels: 3 } })
			.jpeg({ quality: 100 })
			.toBuffer();
		assert.ok(photo.length > SCAN_LIMIT, `${photo.length} bytes`);
		await assertTooLarge(await h.identify(new Uint8Array(photo)), 'identify, a real JPEG');

		await assertTooLarge(await h.add('big1', false, 'sf-bolt', tooBig), 'add');
		// With an id that is no id as well: refused, whichever of the two the server finds first, with
		// an error of the stated shape.
		const both = await h.add('..%2Fx', false, 'sf-bolt', tooBig);
		assert.ok(!both.ok, `add with an invalid card_id: ${both.status}`);
		const refusal = (await both.json()) as Record<string, unknown>;
		assert.deepEqual(Object.keys(refusal).sort(), ['error', 'status'], 'add with an invalid card_id');
		assert.equal(refusal.status, both.status, 'add with an invalid card_id');
		assert.equal(h.cards.get('big1'), null);
		assert.equal(h.images.has('big1'), false);
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), []);

		assert.equal((await h.add('ok1', false, 'sf-bolt', atLimit)).status, 201);
		assert.equal(h.images.has('ok1'), true);
	} finally {
		await h.cleanup();
	}
});

test('a JSON update may be 64 KiB; one byte more is a 413 and the card is unchanged', async () => {
	const h = await harness();
	try {
		await h.add('c1');
		const put = (body: string) =>
			h.app.request('/api/cards/c1', {
				method: 'PUT',
				body,
				headers: { 'content-type': 'application/json' },
			});
		/** `{"name":"xxx..."}` of exactly `bytes` bytes. */
		const bodyOf = (bytes: number) => JSON.stringify({ name: 'x'.repeat(bytes - '{"name":""}'.length) });
		assert.equal(Buffer.byteLength(bodyOf(JSON_LIMIT)), JSON_LIMIT);

		await assertTooLarge(await put(bodyOf(JSON_LIMIT + 1)), 'update');
		assert.equal(h.cards.get('c1')?.name, 'Lightning Bolt');

		assert.equal((await put(bodyOf(JSON_LIMIT))).status, 200);
		assert.equal(h.cards.get('c1')?.name.length, JSON_LIMIT - '{"name":""}'.length);
	} finally {
		await h.cleanup();
	}
});

test('an import file may be 8 MiB; one byte more is a 413 and the library is unchanged', async () => {
	const h = await harness();
	try {
		const post = (body: string, query = '') =>
			h.app.request(`/api/import${query}`, { method: 'POST', body, headers: { 'content-type': 'text/csv' } });
		// One card, padded to size with blank lines (which the parser skips).
		const csv = 'Count,Name,Edition,Collector Number,Foil\n1,Inferno Titan,m11,146,\n';
		const fileOf = (bytes: number) => csv + '\n'.repeat(bytes - csv.length);

		const res = await post(fileOf(CSV_LIMIT));
		assert.equal(res.status, 200);
		assert.deepEqual((await res.json()) as ImportResponse, {
			rows: 1,
			added: 1,
			updated: 0,
			unmatched: 0,
			unmatched_names: [],
		});
		assert.deepEqual(
			h.cards.list().map((c) => [c.scryfall_id, c.count]),
			[['sf-bolt', 1]],
		);

		// One byte more, streamed (an in-process body has no Content-Length), to add to that card.
		await assertTooLarge(await post(fileOf(CSV_LIMIT + 1), '?mode=add'), 'import');
		assert.deepEqual(
			h.cards.list().map((c) => [c.scryfall_id, c.count]),
			[['sf-bolt', 1]],
			'nothing stored',
		);
	} finally {
		await h.cleanup();
	}
});
