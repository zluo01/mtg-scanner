import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, printing, request, type Server, startServer } from '../harness/server.ts';

// Phase 6, open decision 15: each printing is listed once. search.ts, header: "the first row the index
// holds for its id stands for it (front face, first number ...), and it is found by every face name it
// has". The index holds a row per face of a two-faced card and a row per number of a renumbered one.

interface Card {
	scryfall_id: string;
	name: string;
	set_code: string;
	collector_number: string;
	artist: string | null;
}

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): 200, and the cards. */
async function search(server: Server, q: string): Promise<Card[]> {
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200, q);
	return reply.body.cards;
}

/** How many times each id is listed, for those listed more than once. */
function twice(found: Card[]): string[] {
	const ids = found.map((c) => c.scryfall_id);
	return ids.filter((id, i) => ids.indexOf(id) !== i);
}

test('2a.search.name.two-faced-back-face: "Likeness of the Seeker", the back face of neo 172, finds that printing once, under its front face, Azusa\'s Many Journeys', async (t) => {
	const server = await startServer(t);
	const azusa = await printing('neo', '172');
	const [front, back] = (await indexOf()).byId.get(azusa.scryfall_id)!;
	assert.deepEqual(
		[front?.name, back?.name],
		["Azusa's Many Journeys", 'Likeness of the Seeker'],
		'the state',
	);

	const found = await search(server, 'Likeness of the Seeker');

	assert.deepEqual(found, [
		{
			scryfall_id: front!.scryfall_id,
			name: front!.name,
			set_code: front!.set_code,
			collector_number: front!.collector_number,
			artist: front!.artist,
		},
	]);
});

test('2a.search.name.printing-listed-twice: no printing is listed twice: "balamb garden" lists fin 272, fin 354 and pfin 272s once each, "Shock" the pmei printing numbered 2024-9 and 2025-1 once, "the" none twice', async (t) => {
	const server = await startServer(t);
	const { byId } = await indexOf();
	const balamb = await Promise.all(
		[
			['fin', '272'],
			['fin', '354'],
			['pfin', '272s'],
		].map(([set, number]) => printing(set!, number!)),
	);
	const pmei = await printing('pmei', '2025-1');
	assert.deepEqual(
		byId.get(pmei.scryfall_id)!.map((p) => p.collector_number),
		['2025-1', '2024-9'],
		'the state: one printing, two numbers',
	);
	for (const p of balamb) {
		const faces = byId.get(p.scryfall_id)!.map((row) => row.name);
		assert.equal(faces.length, 2, `the state: ${p.set_code} ${p.collector_number} has two faces`);
	}

	const garden = await search(server, 'balamb garden');
	const shock = await search(server, 'Shock');
	const the = await search(server, 'the');

	for (const p of balamb) {
		assert.equal(
			garden.filter((c) => c.scryfall_id === p.scryfall_id).length,
			1,
			`${p.set_code} ${p.collector_number}`,
		);
	}
	assert.equal(shock.filter((c) => c.scryfall_id === pmei.scryfall_id).length, 1, 'pmei Shock');
	assert.deepEqual([twice(garden), twice(shock), twice(the)], [[], [], []], 'no id twice');
});

test('2a.search.name.under-limit: "Narset, Parter", fewer than 50 matches, lists every one: each printing of Narset, Parter of Veils, once', async (t) => {
	const server = await startServer(t);
	const narset = [
		...new Set(
			(await indexOf()).rows.filter((p) => p.name === 'Narset, Parter of Veils').map((p) => p.scryfall_id),
		),
	];
	assert.ok(narset.length < 50, 'the state');

	const found = await search(server, 'Narset, Parter');

	assert.deepEqual(found.map((c) => c.scryfall_id).sort(), narset.sort());
});
