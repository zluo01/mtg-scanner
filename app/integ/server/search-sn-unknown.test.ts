import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, request, type Server, startServer } from '../harness/server.ts';

// shared/set-number.ts: a set + number matches the printings of that set whose number begins with the
// number typed. search.ts, search(): those come first, then the names by the name rule (Phase 6, open
// decision 14; shared/fuzzy.ts), which reads the same query as words. An empty answer is the card
// search's "No printings found" (web/src/components/CardSearch.tsx).

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): the whole reply. */
const search = (server: Server, q: string) => request(server, `/api/search?q=${encodeURIComponent(q)}`);

test('2a.search.sn.unknown-set: "zzz 1", a set + number of a set the index does not hold: 200, no card', async (t) => {
	const server = await startServer(t);
	assert.ok(!(await indexOf()).rows.some((p) => p.set_code === 'zzz'), 'the state: no set zzz');

	const reply = await search(server, 'zzz 1');

	assert.deepEqual([reply.status, reply.body], [200, { cards: [] }]);
});

test('2a.search.sn.unknown-number: "m11 999", a set the index holds and a number it does not: 200, no card', async (t) => {
	const server = await startServer(t);

	const reply = await search(server, 'm11 999');

	assert.deepEqual([reply.status, reply.body], [200, { cards: [] }]);
});

test('2a.search.sn.not-a-set-falls-to-names: "ing 100" reads as set + number, but no set is called ing, so the names answer: every printing of Borrowing 100,000 Arrows', async (t) => {
	const server = await startServer(t);
	const { rows } = await indexOf();
	assert.ok(!rows.some((p) => p.set_code === 'ing'), 'the state: no set ing');
	// "ing" lies inside "Borrowing" and "100" is a word of it; no other name holds both.
	const arrows = new Set(rows.filter((p) => p.name === 'Borrowing 100,000 Arrows').map((p) => p.scryfall_id));

	const reply = await search(server, 'ing 100');

	assert.equal(reply.status, 200);
	const ids = reply.body.cards.map((c: { scryfall_id: string }) => c.scryfall_id);
	assert.deepEqual([...ids].sort(), [...arrows].sort());
});
