import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { request, startServer } from '../harness/server.ts';

// shared/set-number.ts and Phase 5, section 3: a set code is 2-6 letters or digits, then a space, /, #, :
// or a hyphen only when a digit follows, then the number, any characters but a space ("any character in a
// number", decision 27), of which a number need only be the start. A query of another form is read by the
// name rule alone (Phase 6, open decision 14; shared/fuzzy.ts), and no name holds the words of these.

/** Sends `q` as the client encodes it (web/src/lib/api.ts): 200 and no card. */
async function findsNothing(t: TestContext, q: string): Promise<void> {
	const server = await startServer(t);
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.deepEqual([reply.status, reply.body], [200, { cards: [] }], q);
}

test('2a.search.sn.hyphen-before-letter: "plst-xln-217" is no set + number, as a hyphen separates only before a digit, and no name holds its words: 200, no card', (t) =>
	findsNothing(t, 'plst-xln-217'));

test('2a.search.sn.double-hyphen: "m11--146" is no set + number, as the hyphen form is one hyphen before a digit, and no name holds its words: 200, no card', (t) =>
	findsNothing(t, 'm11--146'));

test('2a.search.sn.underscore-separator: "m11_146" is no set + number, as an underscore separates nothing, and no name holds its words: 200, no card', (t) =>
	findsNothing(t, 'm11_146'));

test('2a.search.sn.dot-separator: "m11.146" is no set + number, as a period separates nothing, and no name holds it: 200, no card', (t) =>
	findsNothing(t, 'm11.146'));

test('2a.search.sn.trailing-separator: in "m11 146/" the number is "146/", which no m11 number begins with, and no name holds the words: 200, no card', (t) =>
	findsNothing(t, 'm11 146/'));

test('2a.search.sn.number-only: "146", a number with no set, is read as a name only, and no name holds it: 200, no card', (t) =>
	findsNothing(t, '146'));
