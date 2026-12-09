import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, printing, request, type Server, startServer } from '../harness/server.ts';

// shared/set-number.ts: the number may be only its start. search.ts, search(), and Phase 5, section 3
// (the owner's rule): the closest first, "the number exactly as typed, then the numbers that add the
// fewest characters to it, so 14 gives 140 before 1400, with ties in number order", English first within
// one number; one row per printing (#byNumber); up to 50 (Phase 5, REST API). What a route lists by name
// is typed below; the numbers it leaves at "and on" are read from the index.

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): 200, and the cards. */
async function search(
	server: Server,
	q: string,
): Promise<{ scryfall_id: string; set_code: string; collector_number: string }[]> {
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200, q);
	return reply.body.cards;
}

/** The numbers `from` to `to` as text. */
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

const numeric = new Intl.Collator('en', { numeric: true });

/**
 * From the index, not the app: the numbers of `set`'s printings that begin with `typed` and add `added`
 * characters to it, one per printing, in number order, English first within one number.
 */
async function numbersAdding(set: string, typed: string, added: number): Promise<string[]> {
	const seen = new Set<string>();
	const held = (await indexOf()).rows.filter((p) => {
		const n = p.collector_number;
		if (p.set_code !== set || n.length !== typed.length + added || !n.toLowerCase().startsWith(typed))
			return false;
		if (seen.has(p.scryfall_id)) return false;
		seen.add(p.scryfall_id);
		return true;
	});
	return held
		.sort(
			(a, b) =>
				numeric.compare(a.collector_number, b.collector_number) ||
				Number(a.lang !== 'en') - Number(b.lang !== 'en'),
		)
		.map((p) => p.collector_number);
}

test('2a.search.sn.partial-order-stars: "10e 1", the owner\'s example, lists 1, 1★, 10 to 19, then 11★, 15★, 19★, then 100 and on, 50 in all', async (t) => {
	const server = await startServer(t);
	// Phase 5, section 3, word for word; then the other numbers that add two characters, from the index.
	const stated = ['1', '1★', ...range(10, 19), '11★', '15★', '19★'];
	const andOn = (await numbersAdding('10e', '1', 2)).filter((n) => !stated.includes(n));

	const found = await search(server, '10e 1');

	assert.deepEqual(
		found.map((c) => `${c.set_code} ${c.collector_number}`),
		[...stated, ...andOn].slice(0, 50).map((n) => `10e ${n}`),
	);
});

test('2a.search.sn.star-prefix: "10e 317", the whole of 10e 317 and the start of 10e 317★, lists 10e 317 first, then 10e 317★', async (t) => {
	const server = await startServer(t);
	const plain = await printing('10e', '317');
	const star = await printing('10e', '317★');

	const found = await search(server, '10e 317');

	assert.deepEqual(
		found.slice(0, 2).map((c) => c.scryfall_id),
		[plain.scryfall_id, star.scryfall_id],
	);
});

test('2a.search.sn.partial-number: "m11 14" lists m11 14 first, then 140 to 149 in number order', async (t) => {
	const server = await startServer(t);

	const found = await search(server, 'm11 14');

	assert.deepEqual(
		found.map((c) => `${c.set_code} ${c.collector_number}`),
		['14', ...range(140, 149)].map((n) => `m11 ${n}`),
	);
});

test('2a.search.sn.partial-one-digit: "neo 1" lists neo 1, then 10 to 19, then 100 and on, 50 in all', async (t) => {
	const server = await startServer(t);
	// The route's own list, then the numbers that add two characters, from the index. Some are two-faced
	// printings, two rows of the index each: listed once.
	const stated = ['1', ...range(10, 19)];
	const andOn = await numbersAdding('neo', '1', 2);

	const found = await search(server, 'neo 1');

	assert.deepEqual(
		found.map((c) => `${c.set_code} ${c.collector_number}`),
		[...stated, ...andOn].slice(0, 50).map((n) => `neo ${n}`),
	);
});

test('2a.search.sn.word-set-all-letter-numbers: "all 1" lists the numbers that add one character (1a, 1b, 14, 16 to 19) in number order, then those that add two (10a, 10b, 11a …) in number order', async (t) => {
	const server = await startServer(t);
	// The route's own list, then the numbers that add two characters, from the index.
	const stated = ['1a', '1b', '14', '16', '17', '18', '19'];
	const twoAdded = await numbersAdding('all', '1', 2);

	const found = await search(server, 'all 1');

	assert.deepEqual(
		found.map((c) => `${c.set_code} ${c.collector_number}`),
		[...stated, ...twoAdded].slice(0, 50).map((n) => `all ${n}`),
	);
});

test('2a.search.sn.renumbered-pmei-partial: "pmei 2026-1" lists pmei 2026-1, Command Tower, first, then 2026-10 to 2026-19, the renumbered printing once', async (t) => {
	const server = await startServer(t);
	const tower = await printing('pmei', '2026-1');
	assert.deepEqual(
		(await indexOf()).byId.get(tower.scryfall_id)!.map((p) => p.collector_number),
		['2026-01', '2026-1'],
		'the state: Command Tower under its old and its new number',
	);

	const found = await search(server, 'pmei 2026-1');

	assert.deepEqual(
		found.map((c) => `${c.set_code} ${c.collector_number}`),
		['1', ...range(10, 19)].map((n) => `pmei 2026-${n}`),
	);
	assert.equal(found[0]!.scryfall_id, tower.scryfall_id, 'Command Tower');
});
