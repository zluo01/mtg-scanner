import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, printing, request, type Server, startServer } from '../harness/server.ts';

// Phase 5, REST API: GET /api/search?q=, at least 2 characters, a name or a set code + collector number,
// answers { cards: ScryfallCard[] }, up to 50. The name rule (Phase 6, open decision 14; shared/fuzzy.ts):
// case, accents and punctuation do not count; a typed word of up to three letters holds no typo.

interface Card {
	scryfall_id: string;
	name: string;
	artist: string | null;
}

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): 200, and the cards. */
async function search(server: Server, q: string): Promise<Card[]> {
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200, q);
	return reply.body.cards;
}

/** A name in words, as the name rule reads it (shared/fuzzy.ts): accents, case, apostrophes and periods gone. */
const words = (name: string) =>
	name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/['‘’ʼ`´.]/g, '')
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);

test('2a.search.q.two-chars: "ab", two characters, is accepted: 200, up to 50 printings found by name, each once, each holding ab in a word', async (t) => {
	const server = await startServer(t);
	const { byId } = await indexOf();

	const found = await search(server, 'ab');

	assert.ok(found.length > 0 && found.length <= 50, `${found.length} cards`);
	const ids = found.map((c) => c.scryfall_id);
	assert.equal(new Set(ids).size, ids.length, 'each printing once');
	for (const c of found) {
		const faces = byId.get(c.scryfall_id)!.map((p) => p.name);
		assert.ok(
			faces.some((n) => words(n).some((w) => w.includes('ab'))),
			`${c.name}: ab in a word of its name`,
		);
	}
});

test('2a.search.name.case-insensitive: "LIGHTNING BOLT" in capitals gives the answer "Lightning Bolt" gives, Lightning Bolt first', async (t) => {
	const server = await startServer(t);

	const upper = await search(server, 'LIGHTNING BOLT');

	assert.equal(upper[0]?.name, 'Lightning Bolt');
	assert.deepEqual(upper, await search(server, 'Lightning Bolt'));
});

test('2a.search.name.no-match: "zzqqxx", which no name comes near, answers 200 with no card', async (t) => {
	const server = await startServer(t);

	const reply = await request(server, '/api/search?q=zzqqxx');

	assert.deepEqual([reply.status, reply.body], [200, { cards: [] }]);
});

test('2a.search.name.longest: the longest name in the index, 141 characters, typed whole, lists its one printing, unh 107', async (t) => {
	const server = await startServer(t);
	const longest = (await indexOf()).rows.reduce((a, b) => (b.name.length > a.name.length ? b : a));
	const unh = await printing('unh', '107');
	assert.deepEqual([longest.name.length, longest.scryfall_id], [141, unh.scryfall_id], 'the state');

	const found = await search(server, longest.name);

	assert.deepEqual(
		found.map((c) => c.scryfall_id),
		[unh.scryfall_id],
	);
});

test('2a.search.name.public-fields-only: every card of an answer carries exactly scryfall_id, name, set_code, collector_number and artist, the artist a string or null', async (t) => {
	const server = await startServer(t);
	const general = await printing('unk', 'MZ05a');
	assert.ok(!general.artist, 'the state: The Convincing General has no artist in the index');

	// The route's query, and one that finds the printing with no artist.
	const found = [...(await search(server, 'ab')), ...(await search(server, 'the convincing general'))];

	for (const c of found as unknown as Record<string, unknown>[]) {
		assert.deepEqual(
			Object.keys(c).sort(),
			['artist', 'collector_number', 'name', 'scryfall_id', 'set_code'],
			`${c.name}`,
		);
		assert.ok(typeof c.artist === 'string' || c.artist === null, `${c.name}: artist`);
	}
});
