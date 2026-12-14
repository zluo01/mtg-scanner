/** The web client against the real routes: its `fetch` is handed to the app, in this process. */
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { ApiError, api } from '../../web/src/lib/api.ts';
import { CUT_OUT, FAKE_JPEG, fixedFinder } from './helpers.ts';
import { harness } from './http-harness.ts';

const JPEG = new Blob([FAKE_JPEG], { type: 'image/jpeg' });
const BOLT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

/** A fresh app that answers the client's `fetch` until the test ends. */
async function served(t: TestContext, ...overrides: Parameters<typeof harness>) {
	const h = await harness(...overrides);
	t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => h.app.request(path, init));
	t.after(h.cleanup);
	return h;
}

test('client scan: find, identify, then add; the cut-out comes back as its JPEG, and the printing and foil arrive as sent', async (t) => {
	await served(t);
	const cut = await api.find(JPEG);
	assert.equal(cut.found, 1);
	assert.deepEqual(new Uint8Array(await cut.jpeg!.arrayBuffer()), CUT_OUT);
	assert.equal(cut.jpeg!.type, 'image/jpeg');
	const found = await api.identify(cut.jpeg!);
	assert.equal(found.candidates[0]?.scryfall_id, 'sf-bolt');

	const added = await api.addScan(BOLT, JPEG, { scryfall_id: 'sf-bolt', foil: true });
	assert.equal(added.card.card_id, BOLT);
	assert.equal(added.card.scryfall_id, 'sf-bolt');
	assert.equal(added.card.foil, true);

	// A photo with no type of its own, of the same printing not in foil: another card.
	const plain = await api.addScan(OTHER, new Blob([FAKE_JPEG]), { scryfall_id: 'sf-bolt', foil: false });
	assert.equal(plain.card.card_id, OTHER);
	assert.equal(plain.card.foil, false);

	const ids = (await api.library()).cards.map((c) => c.card_id).sort();
	assert.deepEqual(ids, [BOLT, OTHER]);
});

test('client find: a photo with no card, or several, comes back as how many, with no cut-out', async (t) => {
	await served(t, { finder: fixedFinder({ found: 3, jpeg: null }) });
	assert.deepEqual(await api.find(JPEG), { found: 3, jpeg: null });
});

test('client update: stored, and a refusal carries the server status and message', async (t) => {
	await served(t);
	await api.addScan(BOLT, JPEG, { scryfall_id: 'sf-bolt', foil: false });
	// One fewer than the only copy.
	await assert.rejects(api.update(BOLT, { count_change: -1 }), (err) => {
		assert.ok(err instanceof ApiError);
		assert.equal(err.status, 400);
		assert.equal(err.message, 'Copies must stay between 1 and 9999');
		return true;
	});
	assert.equal((await api.update(BOLT, { count_change: 1 })).card.count, 2);
});

test('client search: a set code and collector number finds the printing', async (t) => {
	await served(t);
	const hits = (await api.search('m11 146')).cards.map((c) => c.scryfall_id);
	assert.deepEqual(hits, ['sf-bolt']);
});

test('client import and export: the file is read, both export links answer', async (t) => {
	const h = await served(t);
	const csv = new Blob(['Count,Name,Edition,Collector Number,Foil\n2,Lightning Bolt,m11,146,\n']);
	const imported = await api.importCsv(csv, 'add');
	assert.deepEqual([imported.rows, imported.unmatched], [1, 0]);

	for (const url of [api.exportUrl(), api.exportUrl('moxfield')]) {
		assert.equal((await h.app.request(url)).status, 200, url);
	}
});

test('client remove: the card is gone, the other one stays', async (t) => {
	await served(t);
	await api.addScan(BOLT, JPEG, { scryfall_id: 'sf-bolt', foil: false });
	await api.addScan(OTHER, JPEG, { scryfall_id: 'sf-bolt', foil: true });

	assert.deepEqual(await api.remove(BOLT), { success: true });
	const left = (await api.library()).cards.map((c) => c.card_id);
	assert.deepEqual(left, [OTHER]);
});
