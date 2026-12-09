import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, request, type Server, startServer } from '../harness/server.ts';

// search.ts, search(): names "closest first (the whole name, its first words, words in any order, inside a
// word); a printing takes the closest of its names; ties break by name, set, collector number
// (numeric-aware)"; at most 50 (Phase 5, REST API). Phase 6, open decisions 14 (closest match first) and
// 15 (each printing once).

interface Card {
	scryfall_id: string;
	name: string;
	set_code: string;
	collector_number: string;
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

/** Every name a printing is found by (search.ts): each of its faces in the index, and the faces joined. */
async function namesOf(id: string): Promise<string[]> {
	const faces = [...new Set((await indexOf()).byId.get(id)!.map((p) => p.name))];
	return faces.length > 1 ? [...faces, faces.join(' // ')] : faces;
}

const numeric = new Intl.Collator('en', { numeric: true });
const bySetAndNumber = (a: Card, b: Card) =>
	numeric.compare(a.set_code, b.set_code) || numeric.compare(a.collector_number, b.collector_number);

test('2a.search.name.exact: "Shock" lists every printing named Shock first, each once, by set code (numeric: 9ed before 10e) then number, then names beginning with the word; at most 50', async (t) => {
	const server = await startServer(t);
	const { rows, byId } = await indexOf();
	// Each printing by the first row the index holds for it.
	const shock = [...new Set(rows.filter((p) => p.name === 'Shock').map((p) => p.scryfall_id))]
		.map((id) => byId.get(id)![0]!)
		.sort(bySetAndNumber);

	const found = await search(server, 'Shock');

	assert.ok(found.length <= 50, `${found.length} cards`);
	assert.deepEqual(
		found.slice(0, shock.length).map((c) => c.scryfall_id),
		shock.map((p) => p.scryfall_id),
		'the whole name first',
	);
	for (const c of found.slice(shock.length)) {
		const begins = (await namesOf(c.scryfall_id)).some((n) => words(n)[0]!.startsWith('shock'));
		assert.ok(begins, `then a name beginning with the word: ${c.name}`);
	}
});

test('2a.search.name.word-start: "bolt" lists the names beginning with it before those with a later word beginning with it, before those holding it inside a word, each group by name; at most 50', async (t) => {
	const server = await startServer(t);
	const name = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
	/** 0: the first word begins with bolt; 1: a later word does; 2: bolt is inside a word. */
	const group = async (c: Card) =>
		Math.min(
			...(await namesOf(c.scryfall_id))
				.map(words)
				.map((w) => (w[0]!.startsWith('bolt') ? 0 : w.some((x) => x.startsWith('bolt')) ? 1 : 2)),
		);

	const found = await search(server, 'bolt');

	assert.ok(found.length <= 50, `${found.length} cards`);
	const groups = await Promise.all(found.map(group));
	assert.ok(groups.includes(0) && groups.includes(1), `both groups listed: ${groups}`);
	for (let i = 1; i < found.length; i++) {
		const [a, b] = [found[i - 1]!, found[i]!];
		assert.ok(groups[i - 1]! <= groups[i]!, `${a.name} (${groups[i - 1]}) before ${b.name} (${groups[i]})`);
		if (groups[i - 1] === groups[i]) assert.ok(name.compare(a.name, b.name) <= 0, `${a.name}, ${b.name}`);
	}
});

test('2a.search.name.prefix-before-substring: "ightning bo", part of a word, matches inside it; every name matches so, alike, and they come by name, set, number: Emeritus of Conflict // Lightning Bolt, then Lightning Bolt', async (t) => {
	const server = await startServer(t);
	const name = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

	const found = await search(server, 'ightning bo');

	for (const c of found) {
		const w = words(c.name);
		assert.ok(
			w.some((x) => x.indexOf('ightning') > 0) && w.some((x) => x.includes('bo')),
			`${c.name}: ightning inside a word, and bo`,
		);
	}
	assert.deepEqual(
		[...new Set(found.map((c) => c.name))],
		['Emeritus of Conflict // Lightning Bolt', 'Lightning Bolt'],
	);
	const ordered = [...found].sort((a, b) => name.compare(a.name, b.name) || bySetAndNumber(a, b));
	assert.deepEqual(found, ordered, 'by name, set, number');
});

test('2a.search.name.limit-50: "the", held by thousands of names, lists exactly 50, the closest: names beginning with the word', async (t) => {
	const server = await startServer(t);

	const found = await search(server, 'the');

	assert.equal(found.length, 50);
	for (const c of found) {
		const begins = (await namesOf(c.scryfall_id)).some((n) => words(n)[0]!.startsWith('the'));
		assert.ok(begins, `${c.name}: a name whose first word begins with "the"`);
	}
});
