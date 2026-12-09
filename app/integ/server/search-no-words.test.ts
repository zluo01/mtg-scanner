import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { request, startServer } from '../harness/server.ts';

// Phase 5, REST API: q of two characters or more is accepted. Phase 6, open decision 14, and the name rule
// in shared/fuzzy.ts: punctuation does not count, a name and a query are read as words of letters and
// digits, and a query with no words matches no name. Neither query below is a set + number
// (shared/set-number.ts).

/** Sends `q` as the client encodes it (web/src/lib/api.ts): accepted, 200, and no card. */
async function findsNothing(t: TestContext, q: string): Promise<void> {
	const server = await startServer(t);
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.deepEqual([reply.status, reply.body], [200, { cards: [] }], q);
}

test('2a.search.sn.separators-only: "//", two characters and no words, is accepted and lists no card', (t) =>
	findsNothing(t, '//'));

test('2a.search.sn.emoji: two emoji, two characters of four bytes each and no words, are accepted and list no card', (t) =>
	findsNothing(t, '🔥🔥'));
