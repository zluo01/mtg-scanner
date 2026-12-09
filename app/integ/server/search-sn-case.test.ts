import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { printing, request, startServer } from '../harness/server.ts';

// shared/set-number.ts and Phase 5, section 3: a set + number is accepted "in any case", and `plst tsp-157`
// "keeps its hyphenated number" (a hyphen separates only before a digit). The index writes these numbers
// with capitals: plst XLN-217, unk MZ05a. The set + number hits come first (search.ts, search()).

/** Sends `q` as the client encodes it (web/src/lib/api.ts): 200, and the printing at `set` `number` first. */
async function listsFirst(t: TestContext, q: string, set: string, number: string): Promise<void> {
	const server = await startServer(t);
	const wanted = await printing(set, number);
	assert.equal(wanted.collector_number, number, 'the state: the number as the index writes it');
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200);
	assert.equal(reply.body.cards[0]?.scryfall_id, wanted.scryfall_id, `${q}: ${wanted.name} first`);
}

test('2a.search.sn.hyphenated-number: "plst xln-217", a hyphenated number in lower case, lists plst XLN-217 first', (t) =>
	listsFirst(t, 'plst xln-217', 'plst', 'XLN-217'));

test('2a.search.sn.hyphenated-number-upper: "PLST XLN-217", set and number in upper case, lists plst XLN-217 first', (t) =>
	listsFirst(t, 'PLST XLN-217', 'plst', 'XLN-217'));

test('2a.search.sn.letters-mixed-case: "unk mz05a", typed in lower case, lists unk MZ05a, stored in mixed case, first', (t) =>
	listsFirst(t, 'unk mz05a', 'unk', 'MZ05a'));
