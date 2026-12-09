import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, request, type Server, startServer } from '../harness/server.ts';

// README, API: GET /api/search?q= is "Name, or set code + collector number, over the reference index": the
// card search reads no artist and no set name (the library search reads set names; the card search does
// not), and a set code is read as a set only with a number (shared/set-number.ts). Names by the rule of
// Phase 6, open decision 14 (shared/fuzzy.ts).

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): the whole reply. */
const search = (server: Server, q: string) => request(server, `/api/search?q=${encodeURIComponent(q)}`);

/** A name in words, as the name rule reads it (shared/fuzzy.ts): accents, case, apostrophes and periods gone. */
const words = (name: string) =>
	name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/['‘’ʼ`´.]/g, '')
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);

test('2a.search.name.artist-not-searched: "Christopher Rush", an artist of the index and no card name, answers 200 with no card', async (t) => {
	const server = await startServer(t);
	assert.ok(
		(await indexOf()).rows.some((p) => p.artist === 'Christopher Rush'),
		'the state: an artist of the index',
	);

	const reply = await search(server, 'Christopher Rush');

	assert.deepEqual([reply.status, reply.body], [200, { cards: [] }]);
});

test('2a.search.name.set-name-not-searched: "Kamigawa: Neon Dynasty", a set name of the index and no card name, answers 200 with no card', async (t) => {
	const server = await startServer(t);
	assert.ok(
		(await indexOf()).rows.some((p) => p.set_name === 'Kamigawa: Neon Dynasty'),
		'the state: a set name of the index',
	);

	const reply = await search(server, 'Kamigawa: Neon Dynasty');

	assert.deepEqual([reply.status, reply.body], [200, { cards: [] }]);
});

test('2a.search.name.set-code-alone: "neo", a set code with no number, is read as a name only: every printing listed has a name with neo in a word, none listed for being in NEO', async (t) => {
	const server = await startServer(t);
	const { byId } = await indexOf();

	const reply = await search(server, 'neo');

	assert.equal(reply.status, 200);
	const cards: { scryfall_id: string; name: string }[] = reply.body.cards;
	assert.ok(cards.length > 0, 'names hold neo');
	for (const c of cards) {
		const names = byId.get(c.scryfall_id)!.map((p) => p.name);
		assert.ok(
			names.some((n) => words(n).some((w) => w.includes('neo'))),
			`${c.name}: neo in a word of its name`,
		);
	}
});
