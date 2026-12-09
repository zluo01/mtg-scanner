import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addCard, importCards, photos, printing, request, startServer } from '../harness/server.ts';

const STORED = [
	'card_id',
	'scryfall_id',
	'name',
	'set_code',
	'collector_number',
	'foil',
	'count',
	'created_at',
	'updated_at',
];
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

test('2a.cards.library.mixed: every card once, newest added first, with the stored fields, the attributes of its printing and has_photo', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const kor = await printing('zen', '21');
	const wings = await printing('me2', '199');
	// Imported with their own added dates, both older than the two scans that follow.
	await importCards(
		server,
		'Count,Name,Edition,Collector Number,Foil,Last Modified\n' +
			'2,Kor Outfitter,zen,21,,2026-01-02 10:00:00.000000\n' +
			'1,Wings of Aesthir,me2,199,foil,2026-01-01 10:00:00.000000\n',
	);
	const plain = (await addCard(server, titan.scryfall_id)).card.card_id;
	const foil = (await addCard(server, titan.scryfall_id, { foil: true })).card.card_id;

	const reply = await request(server, '/api/library');

	assert.equal(reply.status, 200);
	const cards = reply.body.cards as Record<string, unknown>[];
	assert.deepEqual(
		cards.map((c) => [c.name, c.foil, c.count]),
		[
			['Inferno Titan', true, 1],
			['Inferno Titan', false, 1],
			['Kor Outfitter', false, 2],
			['Wings of Aesthir', true, 1],
		],
		'every card once, newest added first',
	);
	for (const c of cards) {
		assert.deepEqual(
			Object.keys(c).sort(),
			[...STORED, ...ATTRIBUTES, 'has_photo'].sort(),
			`the fields of ${c.name}`,
		);
		const p = [titan, kor, wings].find((x) => x.scryfall_id === c.scryfall_id)!;
		for (const a of ATTRIBUTES) assert.equal(c[a], p[a], `${c.name}: ${a} is the index's`);
	}
	assert.deepEqual(
		cards.map((c) => c.has_photo),
		[true, true, false, false],
		'has_photo: the two scans have photos, the imported cards none',
	);
	assert.deepEqual(
		photos(server),
		[`${foil}.jpg`, `${plain}.jpg`].sort(),
		'the photo folder holds the two scans',
	);
});
