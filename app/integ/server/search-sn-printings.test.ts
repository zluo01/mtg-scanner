import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { indexOf, printing, request, type Server, startServer } from '../harness/server.ts';

// A printing has several rows in the index when it has two faces (metadata.ts: one row per face, the
// front face first) or was renumbered (metadata.ts, CardCatalog: "the number lookup registers every
// distinct set + number a printing has had"; Phase 5, Experiment 5). search.ts, #byNumber: one row per
// printing. shared/set-number.ts: a printing is found in any language.

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): 200, and the cards. */
async function search(server: Server, q: string): Promise<{ scryfall_id: string; name: string }[]> {
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200, q);
	return reply.body.cards;
}

/** Each number the index holds for this printing, in its order. */
const numbers = async (id: string) => (await indexOf()).byId.get(id)!.map((p) => p.collector_number);

/** The renumbered printing at `set` `number`, held under both `held`: `q` lists it first. */
async function findsRenumbered(t: TestContext, q: string, set: string, number: string, held: string[]) {
	const server = await startServer(t);
	const renumbered = await printing(set, number);
	assert.deepEqual(await numbers(renumbered.scryfall_id), held, 'the state: one printing, two numbers');
	const found = await search(server, q);
	assert.equal(found[0]?.scryfall_id, renumbered.scryfall_id, `${q}: ${renumbered.name}`);
}

test('2a.search.sn.renumbered-old-number: "unk 20240802", the second number the index holds for The Convincing General, finds that printing', (t) =>
	findsRenumbered(t, 'unk 20240802', 'unk', '20240802', ['MZ05a', '20240802']));

test('2a.search.sn.renumbered-new-number: "unk MZ05a", the first number the index holds for The Convincing General, finds the same printing', (t) =>
	findsRenumbered(t, 'unk MZ05a', 'unk', 'MZ05a', ['MZ05a', '20240802']));

test('2a.search.sn.renumbered-pmei-stale: "pmei 2026-01", the number Command Tower had before Scryfall renumbered it 2026-1, finds that printing', (t) =>
	findsRenumbered(t, 'pmei 2026-01', 'pmei', '2026-1', ['2026-01', '2026-1']));

test('2a.search.sn.two-faced-once: "neo 172", two rows of the index for one two-faced printing, lists it once, under its front face', async (t) => {
	const server = await startServer(t);
	const azusa = await printing('neo', '172');
	const faces = (await indexOf()).byId.get(azusa.scryfall_id)!.map((p) => p.name);
	assert.deepEqual(faces, ["Azusa's Many Journeys", 'Likeness of the Seeker'], 'the state: two faces');

	const found = await search(server, 'neo 172');

	assert.deepEqual(
		found.map((c) => [c.scryfall_id, c.name]),
		[[azusa.scryfall_id, faces[0]]],
	);
});

test('2a.search.sn.non-english-printing: "neo 299", whose only printing is Japanese, finds that printing', async (t) => {
	const server = await startServer(t);
	const mountain = await printing('neo', '299');
	assert.equal(mountain.lang, 'ja', 'the state: a Japanese printing');

	const found = await search(server, 'neo 299');

	assert.equal(found[0]?.scryfall_id, mountain.scryfall_id);
});
