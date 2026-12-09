import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CardCatalog } from '../src/metadata.ts';
import { meta } from './helpers.ts';

const ids = (rows: { scryfall_id: string }[]) => rows.map((r) => r.scryfall_id);

/** One set, no English printing anywhere. The order of the rows matters and is part of each case. */
const printings = [
	meta({ scryfall_id: 'ja', set_code: 'neo', collector_number: '1', lang: 'ja' }),
	meta({ scryfall_id: 'de', set_code: 'neo', collector_number: '1', lang: 'de' }),
	meta({ scryfall_id: 'fr-only', set_code: 'neo', collector_number: '2', lang: 'fr' }),
	meta({ scryfall_id: 'zh', set_code: 'neo', collector_number: '3', lang: 'zhs' }),
	meta({ scryfall_id: 'nolang', set_code: 'neo', collector_number: '3', lang: null }),
];

test('a double-faced card is one printing, known by its front face', () => {
	const face = { scryfall_id: 'dfc', set_code: 'mh3', collector_number: '244' };
	const catalog = new CardCatalog([
		meta({ ...face, name: 'Front', artist: 'Front Artist' }),
		meta({ ...face, name: 'Back', artist: 'Back Artist' }),
	]);
	assert.equal(catalog.get('dfc')?.name, 'Front');
	assert.equal(catalog.attributes('dfc').artist, 'Front Artist');
	assert.equal(catalog.findPrintings('mh3', '244').length, 1);
});

test("a printing's face names: both faces of a two-faced card, front first; null for one face, for one name under two numbers, and for a printing the index does not hold", () => {
	const catalog = new CardCatalog([
		meta({ scryfall_id: 'fell', name: 'Fell the Profane', set_code: 'mh3', collector_number: '244' }),
		meta({ scryfall_id: 'fell', name: 'Fell Mire', set_code: 'mh3', collector_number: '244' }),
		meta({ scryfall_id: 'fire-ice', name: 'Fire // Ice', set_code: 'mh2', collector_number: '290' }),
		meta({ scryfall_id: 'general', name: 'The Convincing General', collector_number: 'MZ05a' }),
		meta({ scryfall_id: 'general', name: 'The Convincing General', collector_number: '20240802' }),
	]);
	// The back face, Fell Mire, comes first by name: front first is the index's order, not the alphabet's.
	assert.deepEqual(catalog.attributes('fell').face_names, ['Fell the Profane', 'Fell Mire']);
	assert.equal(catalog.attributes('fire-ice').face_names, null, 'a split card held as one row');
	assert.equal(catalog.attributes('general').face_names, null, 'a renumbered printing');
	assert.equal(catalog.attributes('gone').face_names, null, 'not in the index');
});

test('a printing with no language counts as English', () => {
	const catalog = new CardCatalog(printings);
	// The Chinese row comes first in the index; the row without a language is listed ahead of it.
	assert.deepEqual(ids(catalog.findPrintings('neo', '3')), ['nolang', 'zh']);
	assert.equal(catalog.findPrinting('NEO', '3')?.scryfall_id, 'nolang');
});

test('findPrinting falls back to whatever printing is there when there is no English one', () => {
	const catalog = new CardCatalog(printings);
	assert.equal(catalog.size, 5);
	// "Whatever is there" is the first row the index holds for that number: ja, not de.
	assert.equal(catalog.findPrinting('neo', '1')?.scryfall_id, 'ja');
	assert.equal(catalog.findPrinting('neo', '1', 'de')?.scryfall_id, 'de');
	assert.equal(catalog.findPrinting('neo', '1', 'ko')?.scryfall_id, 'ja');
	assert.equal(catalog.findPrinting('neo', '2', 'en')?.scryfall_id, 'fr-only');
	assert.equal(catalog.findPrinting('neo', '99'), undefined);
});
