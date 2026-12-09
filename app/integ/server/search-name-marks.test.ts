import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, request, type Server, startServer } from '../harness/server.ts';

// Phase 6, open decision 14: the name search ignores punctuation; shared/fuzzy.ts reads a name and a query
// as words, apostrophes (straight or curly) taken out, any other mark separating words. So a name typed
// with its mark and typed without it are the same query.

interface Card {
	scryfall_id: string;
	name: string;
}

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): 200, and the cards. */
async function search(server: Server, q: string): Promise<Card[]> {
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200, q);
	return reply.body.cards;
}

/** The ids of every printing the index holds under this name, sorted. */
const printingsNamed = async (name: string) =>
	[...new Set((await indexOf()).rows.filter((p) => p.name === name).map((p) => p.scryfall_id))].sort();

const ids = (found: Card[]) => found.map((c) => c.scryfall_id);

test('2a.search.name.comma: "Narset, Parter" with its comma gives the answer "narset parter" without it gives, Narset, Parter of Veils first', async (t) => {
	const server = await startServer(t);

	const withComma = await search(server, 'Narset, Parter');

	assert.equal(withComma[0]?.name, 'Narset, Parter of Veils');
	assert.deepEqual(withComma, await search(server, 'narset parter'), 'the comma does not count');
});

test(`2a.search.name.apostrophe: "Siren's Call" with a straight apostrophe, a curly one or none lists the same, every printing of Siren's Call`, async (t) => {
	const server = await startServer(t);

	const straight = await search(server, "Siren's Call");

	assert.deepEqual([...ids(straight)].sort(), await printingsNamed("Siren's Call"));
	assert.deepEqual(await search(server, 'Siren’s Call'), straight, 'a curly apostrophe, as a phone types it');
	assert.deepEqual(await search(server, 'Sirens Call'), straight, 'no apostrophe');
});

test('2a.search.name.ampersand-encoded: "Minsc & Boo", the & sent as %26, gives the answer "minsc boo" gives, Minsc & Boo, Timeless Heroes first', async (t) => {
	const server = await startServer(t);

	const withAmpersand = await search(server, 'Minsc & Boo');

	assert.equal(withAmpersand[0]?.name, 'Minsc & Boo, Timeless Heroes');
	assert.deepEqual(withAmpersand, await search(server, 'minsc boo'), 'the & does not count');
});

test(`2a.search.name.double-quote: 'Henzie "Toolbox"' with its quotes gives the answer "henzie toolbox" gives, every printing of Henzie "Toolbox" Torre`, async (t) => {
	const server = await startServer(t);

	const quoted = await search(server, 'Henzie "Toolbox"');

	assert.deepEqual([...ids(quoted)].sort(), await printingsNamed('Henzie "Toolbox" Torre'));
	assert.deepEqual(quoted, await search(server, 'henzie toolbox'), 'the quotes do not count');
});
