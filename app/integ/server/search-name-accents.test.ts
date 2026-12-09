import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, request, type Server, startServer } from '../harness/server.ts';

// Phase 6, open decision 14: the name search ignores case, accents and punctuation, closest match first
// ("Lim-Dul" without its accent is the owner's example). search.ts, search(): closest first (the whole
// name, its first words, words in any order, inside a word), ties by name; open decision 15: each printing
// once. The index writes û precomposed (NFC); a keyboard may send it as u and a combining circumflex (NFD).

interface Card {
	scryfall_id: string;
	name: string;
}

/** GET /api/search with `q` encoded as the client does (web/src/lib/api.ts): 200, and the cards. */
async function search(server: Server, q: string): Promise<Card[]> {
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200, q);
	return reply.body.cards;
}

const NFC = 'Lim-Dûl';
const NFD = 'Lim-Dûl';

test('2a.search.name.diacritic: "Lim-Dûl" (NFC) lists every printing whose name holds Lim-Dûl, each once: those beginning with it first, Lim-Dûl the Necromancer first, then Legions of Lim-Dûl and Oath of Lim-Dûl', async (t) => {
	const server = await startServer(t);
	const held = new Set((await indexOf()).rows.filter((p) => p.name.includes(NFC)).map((p) => p.scryfall_id));

	const found = await search(server, NFC);

	assert.deepEqual(found.map((c) => c.scryfall_id).sort(), [...held].sort(), 'every Lim-Dûl printing, once');
	assert.equal(found[0]?.name, 'Lim-Dûl the Necromancer');
	// The names that begin with it, then the names holding it later.
	const later = found.slice(found.findIndex((c) => !c.name.startsWith(NFC)));
	assert.deepEqual([...new Set(later.map((c) => c.name))], ['Legions of Lim-Dûl', 'Oath of Lim-Dûl']);
});

test('2a.search.name.diacritic-nfd: "Lim-Dûl" sent decomposed (NFD) lists cards, the same in the same order as "Lim-Dûl" precomposed and as "Lim-Dul" with no accent', async (t) => {
	const server = await startServer(t);
	assert.notEqual(NFD, NFC, 'the state: two spellings');

	const decomposed = await search(server, NFD);

	assert.ok(decomposed.length > 0, 'not an empty list');
	assert.deepEqual(decomposed, await search(server, NFC), 'as Lim-D%C3%BBl');
	assert.deepEqual(decomposed, await search(server, 'Lim-Dul'), 'as Lim-Dul');
});
