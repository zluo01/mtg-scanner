import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { printing, request, startServer } from '../harness/server.ts';

// shared/set-number.ts and Phase 5, section 3: a set code is 2-6 letters or digits; any character but a
// space belongs to the number ("any character in a number", decision 27), and the numbers listed are those
// that begin with the number typed; the set + number hits come first (search.ts, search()).

/**
 * Sends `q` as the client encodes it (web/src/lib/api.ts): 200, and the ids it lists, with the printing
 * at `set` `number`.
 */
async function search(t: TestContext, q: string, set: string, number: string) {
	const server = await startServer(t);
	const wanted = await printing(set, number);
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200);
	const ids: string[] = reply.body.cards.map((c: { scryfall_id: string }) => c.scryfall_id);
	return { ids, wanted: wanted.scryfall_id };
}

test('2a.search.sn.star: "10e 317★" lists 10e 317★ only, not 10e 317', async (t) => {
	const { ids, wanted } = await search(t, '10e 317★', '10e', '317★');
	assert.deepEqual(ids, [wanted]);
});

test('2a.search.sn.dagger: "mir 280†" lists mir 280† first', async (t) => {
	const { ids, wanted } = await search(t, 'mir 280†', 'mir', '280†');
	assert.equal(ids[0], wanted);
});

test('2a.search.sn.greek-letter: "sld 681Φ", a number with a capital Greek letter, lists sld 681Φ first', async (t) => {
	const { ids, wanted } = await search(t, 'sld 681Φ', 'sld', '681Φ');
	assert.equal(ids[0], wanted);
});

test('2a.search.sn.underscore-number: "pmps08 a1_2007", a six-character set and a number with an underscore, lists that printing first', async (t) => {
	const { ids, wanted } = await search(t, 'pmps08 a1_2007', 'pmps08', 'a1_2007');
	assert.equal(ids[0], wanted);
});

test('2a.search.sn.six-char-set-partial: "pmps08 a1", a six-character set and the start of a number, lists pmps08 a1_2007 first', async (t) => {
	const { ids, wanted } = await search(t, 'pmps08 a1', 'pmps08', 'a1_2007');
	assert.equal(ids[0], wanted);
});

test('2a.search.sn.letter-suffix: "pdft 268p" lists pdft 268p first', async (t) => {
	const { ids, wanted } = await search(t, 'pdft 268p', 'pdft', '268p');
	assert.equal(ids[0], wanted);
});

test('2a.search.sn.long-number: "wc00 tvdl30sb", an eight-character number, lists that printing first', async (t) => {
	const { ids, wanted } = await search(t, 'wc00 tvdl30sb', 'wc00', 'tvdl30sb');
	assert.equal(ids[0], wanted);
});
