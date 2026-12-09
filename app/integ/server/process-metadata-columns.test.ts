import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { generatedIndex, library, newDataDir, printing, request, startServer } from '../harness/server.ts';

// server/src/metadata.ts, header: "the attribute columns are optional so older files still load (their
// attributes come back as `null`)", and the older names of the Rust-written variant are accepted; Phase 5,
// Server: metadata.ts accepts scryfall_id/id, set_code/set, mana_value/cmc and supplies the printing
// attributes attached to every card response (shared/api.ts, CardEntry).

const PRINTINGS = ['m11 146', 'zen 21', 'neo 172'];
const ATTRIBUTES = [
	'artist',
	'type_line',
	'rarity',
	'set_name',
	'colors',
	'mana_value',
	'released_at',
	'face_names',
] as const;

/**
 * The route: the server started on a small index whose metadata file has the shape asked for, then
 * the searches for Inferno Titan and for neo 172, an import of Inferno Titan and two Kor Outfitter, and
 * the library. It must load, and every answer must be what the full file gives, but for `nulled`:
 * those attributes come back as null.
 */
async function assertLoads(
	t: TestContext,
	shape: { drop?: string[]; rename?: Record<string, string> },
	nulled: readonly string[],
): Promise<void> {
	const index = await generatedIndex({ printings: PRINTINGS, ...shape });
	const server = await startServer(t, { dataDir: newDataDir({ index }) });
	const [titan, kor, neo] = await Promise.all([
		printing('m11', '146'),
		printing('zen', '21'),
		printing('neo', '172'),
	]);
	const attributes = (p: typeof titan) => ATTRIBUTES.map((a) => (nulled.includes(a) ? null : p[a]));

	const byName = await request(server, '/api/search?q=Inferno%20Titan');
	const byNumber = await request(server, '/api/search?q=neo%20172');
	const imported = await request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: 'Count,Name,Edition,Collector Number,Foil\n1,Inferno Titan,m11,146,\n2,Kor Outfitter,zen,21,\n',
	});
	const cards = await library(server);

	const artist = (p: typeof titan) => (nulled.includes('artist') ? null : p.artist);
	assert.deepEqual(
		[byName.body.cards[0], byNumber.body.cards[0]],
		[titan, neo].map((p) => ({
			scryfall_id: p.scryfall_id,
			name: p.name,
			set_code: p.set_code,
			collector_number: p.collector_number,
			artist: artist(p),
		})),
		'each search finds its printing',
	);
	assert.deepEqual(
		[imported.status, imported.body],
		[200, { rows: 2, added: 2, updated: 0, unmatched: 0, unmatched_names: [] }],
		'both rows imported',
	);
	// Imported together, the two share an added date; their order is not stated.
	assert.deepEqual(
		cards
			.map((c) => [c.scryfall_id, c.count, ...ATTRIBUTES.map((a) => c[a])])
			.sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
		[
			[titan.scryfall_id, 1, ...attributes(titan)],
			[kor.scryfall_id, 2, ...attributes(kor)],
		].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
		`the library's cards, ${nulled.length > 0 ? nulled.join(', ') : 'no attribute'} null and the rest the index's`,
	);
}

test('2a.process.metadata.cmc: with the mana value column under its older name cmc, the server starts and mana_value comes from it; the rest as on the current names', async (t) => {
	await assertLoads(t, { rename: { mana_value: 'cmc' } }, []);
});

test('2a.process.metadata.no-artist: without the artist column the server starts, and artist comes back as null in both searches and the library; the other attributes are the index’s', async (t) => {
	await assertLoads(t, { drop: ['artist'] }, ['artist']);
});

test('2a.process.metadata.no-type-line: without the type_line column the server starts, and type_line comes back as null; the other attributes are the index’s', async (t) => {
	await assertLoads(t, { drop: ['type_line'] }, ['type_line']);
});

test('2a.process.metadata.no-rarity: without the rarity column the server starts, and rarity comes back as null; the other attributes are the index’s', async (t) => {
	await assertLoads(t, { drop: ['rarity'] }, ['rarity']);
});

test('2a.process.metadata.no-set-name: without the set_name column the server starts, and set_name comes back as null; the other attributes are the index’s', async (t) => {
	await assertLoads(t, { drop: ['set_name'] }, ['set_name']);
});

test('2a.process.metadata.no-colors: without the colors column the server starts, and colors comes back as null (not colourless); the other attributes are the index’s', async (t) => {
	await assertLoads(t, { drop: ['colors'] }, ['colors']);
});

test('2a.process.metadata.no-mana-value: without the mana_value column (and no cmc) the server starts, and mana_value comes back as null; the other attributes are the index’s', async (t) => {
	await assertLoads(t, { drop: ['mana_value'] }, ['mana_value']);
});

test('2a.process.metadata.no-released-at: without the released_at column the server starts, and released_at comes back as null; the other attributes are the index’s', async (t) => {
	await assertLoads(t, { drop: ['released_at'] }, ['released_at']);
});

// The language is never sent: without the column every printing has none, and the import of a row
// with no language (English) still finds its printing.
test('2a.process.metadata.no-lang: without the lang column the server starts, and the searches, the import and the library give what the full file gives', async (t) => {
	await assertLoads(t, { drop: ['lang'] }, []);
});

// The file name is never sent.
test('2a.process.metadata.no-filename: without the filename column the server starts, and the searches, the import and the library give what the full file gives', async (t) => {
	await assertLoads(t, { drop: ['filename'] }, []);
});

test('2a.process.metadata.no-optional: with only the four required columns the server starts, the searches and the import work, and every printing attribute comes back as null', async (t) => {
	const optional = [
		'artist',
		'type_line',
		'rarity',
		'set_name',
		'colors',
		'mana_value',
		'released_at',
		'lang',
		'filename',
	];
	await assertLoads(t, { drop: optional }, ATTRIBUTES);
});
