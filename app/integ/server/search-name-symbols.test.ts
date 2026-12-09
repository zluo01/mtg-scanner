import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, printing, request, type Server, startServer } from '../harness/server.ts';

// Phase 6, open decision 14: the name search ignores punctuation, and the closest match comes first;
// shared/fuzzy.ts reads a name and a query as words of letters and digits, any other mark separating
// them. So a name typed with its mark and typed without it are the same query. The marks are sent
// encoded, as the client sends them (web/src/lib/api.ts, encodeURIComponent).

interface Card {
	scryfall_id: string;
	name: string;
	set_code: string;
	collector_number: string;
}

/** GET /api/search with `q` encoded as the client does: 200, and the cards. */
async function search(server: Server, q: string): Promise<Card[]> {
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200, q);
	return reply.body.cards;
}

const ids = (found: Card[]) => found.map((c) => c.scryfall_id);

test('2a.search.name.plus-encoded: "+2 Mace", the + sent as %2B, gives the answer "2 mace" gives: +2 Mace, afr 1, alone', async (t) => {
	const server = await startServer(t);
	const mace = await printing('afr', '1');

	const plus = await search(server, '+2 Mace');

	assert.deepEqual(ids(plus), [mace.scryfall_id]);
	assert.deepEqual(plus, await search(server, '2 mace'), 'the + does not count');
});

test('2a.search.name.question-mark: "Continue?", the ? sent as %3F, gives the answer "continue" gives: Continue?, tmc 7, alone', async (t) => {
	const server = await startServer(t);
	const card = await printing('tmc', '7');

	const asked = await search(server, 'Continue?');

	assert.deepEqual(ids(asked), [card.scryfall_id]);
	assert.deepEqual(asked, await search(server, 'continue'), 'the ? does not count');
});

test('2a.search.name.percent-encoded: "100%", the % sent as %25, gives the answer "100" gives: every printing of Borrowing 100,000 Arrows, the one name holding the word 100', async (t) => {
	const server = await startServer(t);
	const arrows = [
		...new Set(
			(await indexOf()).rows.filter((p) => p.name === 'Borrowing 100,000 Arrows').map((p) => p.scryfall_id),
		),
	];

	const percent = await search(server, '100%');

	assert.deepEqual([...ids(percent)].sort(), arrows.sort());
	assert.deepEqual(percent, await search(server, '100'), 'the % does not count');
});

test('2a.search.name.split-card: "Fire // Ice" lists every printing of Fire // Ice first, each once, by set then number, then the names holding both words, as "fire ice" does', async (t) => {
	const server = await startServer(t);
	const numeric = new Intl.Collator('en', { numeric: true });
	const { rows, byId } = await indexOf();
	const fireIce = [...new Set(rows.filter((p) => p.name === 'Fire // Ice').map((p) => p.scryfall_id))]
		.map((id) => byId.get(id)![0]!)
		.sort(
			(a, b) =>
				numeric.compare(a.set_code, b.set_code) || numeric.compare(a.collector_number, b.collector_number),
		);

	const split = await search(server, 'Fire // Ice');

	assert.deepEqual(
		ids(split.slice(0, fireIce.length)),
		fireIce.map((p) => p.scryfall_id),
		'the whole name first',
	);
	for (const c of split.slice(fireIce.length)) {
		const lower = c.name.toLowerCase();
		assert.ok(lower.includes('fire') && lower.includes('ice'), `then a name holding both words: ${c.name}`);
	}
	assert.deepEqual(split, await search(server, 'fire ice'), 'the // does not count');
});
