import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEntry } from '../../shared/api.ts';
import { parseSetNumber } from '../../shared/set-number.ts';
import { searchCards } from '../../web/src/lib/filters.ts';
import { CardCatalog } from '../src/metadata.ts';
import { NameSearch } from '../src/search.ts';
import { meta } from './helpers.ts';

const cards = [
	meta({ scryfall_id: '1', name: 'Lightning Bolt', set_code: 'm11', collector_number: '146' }),
	meta({ scryfall_id: '2', name: 'Lightning Bolt', set_code: 'lea', collector_number: '161' }),
	meta({ scryfall_id: '3', name: 'Chain Lightning', set_code: 'leg', collector_number: '1' }),
	meta({ scryfall_id: '4', name: 'Lightning Helix', set_code: 'rav', collector_number: '10' }),
	meta({ scryfall_id: '5', name: 'Bolt Bend', set_code: 'war', collector_number: '2' }),
	meta({ scryfall_id: '6', name: 'Thunderbolt', set_code: 'wth', collector_number: '3' }),
	meta({ scryfall_id: '7', name: 'Lightning Bolt', set_code: 'm11', collector_number: '9' }),
	// The set code is chosen to sort after Thunderbolt's, so only the name puts Firebolt first.
	meta({ scryfall_id: '12', name: 'Firebolt', set_code: 'zen', collector_number: '193' }),
];

const ids = (found: { scryfall_id: string }[]) => found.map((c) => c.scryfall_id);

test('ranks exact > prefix > word start > substring, then name/set/number', () => {
	// Sorted by name these would come out sub, word, exact, prefix: only the rank gives this order.
	const ranked = new NameSearch([
		meta({ scryfall_id: 'sub', name: 'Aaa Thunderbolt' }),
		meta({ scryfall_id: 'word', name: 'Abc Bolt' }),
		meta({ scryfall_id: 'prefix', name: 'Bolt Zzz' }),
		meta({ scryfall_id: 'exact', name: 'Bolt' }),
	]);
	assert.deepEqual(ids(ranked.search('bolt')), ['exact', 'prefix', 'word', 'sub']);

	const s = new NameSearch(cards);
	// prefix: Bolt Bend; word start: Lightning Bolt x3 ordered by set (lea < m11) then numeric
	// collector number (#9 < #146); substring: Firebolt before Thunderbolt, by name.
	assert.deepEqual(ids(s.search('bolt')), ['5', '2', '7', '1', '12', '6']);
	// prefix: Lightning Bolt x3, then Lightning Helix; word start: Chain Lightning, last although
	// its name sorts first.
	assert.deepEqual(ids(s.search('lightning')), ['2', '7', '1', '4', '3']);
	assert.equal(s.search('lightning bolt')[0]!.scryfall_id, '2');
});

test('is case-insensitive, trims, and enforces the minimum length', () => {
	const s = new NameSearch(cards);
	assert.equal(s.search('  LIGHTNING ').length, 5);
	assert.deepEqual(s.search('l'), []);
	assert.deepEqual(s.search('zzz'), []);
	assert.deepEqual(
		ids(new NameSearch([meta({ scryfall_id: 'ow', name: 'Ow' })]).search('ow')),
		['ow'],
		'two are enough',
	);
});

test("accents, case and punctuation do not count: the owner's three examples", () => {
	const s = new NameSearch([
		meta({ scryfall_id: 'vault', name: "Lim-Dûl's Vault" }),
		meta({ scryfall_id: 'necromancer', name: 'Lim-Dûl the Necromancer' }),
		meta({ scryfall_id: 'narset', name: 'Narset, Parter of Veils' }),
		meta({ scryfall_id: 'saga', name: "Urza's Saga" }),
	]);
	// Both begin with the words typed, so they are equally close and come by name.
	assert.deepEqual(ids(s.search('Lim-Dul')), ['necromancer', 'vault'], 'the accent left out');
	assert.deepEqual(ids(s.search('narset parter')), ['narset'], 'the comma left out');
	assert.deepEqual(ids(s.search('urza’s saga')), ['saga'], 'a curly apostrophe, as a phone types it');
});

test('words come in any order, a small typo is forgiven, and the closest match comes first', () => {
	const s = new NameSearch([
		meta({ scryfall_id: 'emeritus', name: 'Emeritus of Conflict // Lightning Bolt' }),
		meta({ scryfall_id: 'bolt', name: 'Lightning Bolt' }),
		meta({ scryfall_id: 'colt', name: 'Lightning Colt' }),
		meta({ scryfall_id: 'narset', name: 'Narset, Parter of Veils' }),
	]);
	assert.deepEqual(ids(s.search('parter of veils narset')), ['narset']);
	// One typo for both; the whole name read word for word is closer than a longer name that sorts first.
	assert.deepEqual(ids(s.search('ligthning bolt')), ['bolt', 'emeritus']);
	// Typed right, a name is not joined by the one a typo away.
	assert.deepEqual(ids(s.search('lightning colt')), ['colt']);
});

test('a two-faced printing is listed once, under its front face, found by either face or both, as close as its closest name', () => {
	// The index holds one row per face under the same id, the front face first.
	const s = new NameSearch([
		meta({ scryfall_id: 'dfc', name: 'Fell the Profane' }),
		meta({ scryfall_id: 'dfc', name: 'Fell Mire' }),
		meta({ scryfall_id: 'fell', name: 'Fell' }),
		meta({ scryfall_id: 'throne', name: 'Throne of the Grim Captain' }),
		meta({ scryfall_id: 'throne', name: 'The Grim Captain' }),
		meta({ scryfall_id: 'locker', name: "The Grim Captain's Locker" }),
	]);
	const names = (query: string) => s.search(query).map((c) => c.name);
	assert.deepEqual(names('fell'), ['Fell', 'Fell the Profane']);
	assert.deepEqual(names('fell mire'), ['Fell the Profane'], 'the back face');
	assert.deepEqual(
		names('Fell the Profane // Fell Mire'),
		['Fell the Profane'],
		'both faces, as Scryfall writes them',
	);
	// The back face is the whole name typed, which puts the printing before a name that only begins with it.
	assert.deepEqual(names('the grim captain'), ['Throne of the Grim Captain', "The Grim Captain's Locker"]);
});

test('a renumbered printing is listed once, under the number the index holds first', () => {
	// The index holds one row per number under the same id, the first number first.
	const s = new NameSearch([
		meta({ scryfall_id: 'general', name: 'The Convincing General', collector_number: 'MZ05a' }),
		meta({ scryfall_id: 'general', name: 'The Convincing General', collector_number: '20240802' }),
		meta({ scryfall_id: 'other', name: 'The Convincing General', collector_number: 'MZ04' }),
	]);
	const numbers = (query: string) => s.search(query).map((c) => c.collector_number);
	assert.deepEqual(numbers('the convincing general'), ['MZ04', 'MZ05a']);
	// A one-word name typed twice, as a phone keyboard can: Shock, pmei 2025-1, is also held as 2024-9. Its rows
	// carry one name, not two faces to join, so it ranks with the other printings of Shock, by set.
	const shock = new NameSearch([
		meta({ scryfall_id: 'pmei', name: 'Shock', set_code: 'pmei', collector_number: '2025-1' }),
		meta({ scryfall_id: 'pmei', name: 'Shock', set_code: 'pmei', collector_number: '2024-9' }),
		meta({ scryfall_id: '6ed', name: 'Shock', set_code: '6ed', collector_number: '206' }),
	]);
	assert.deepEqual(
		shock.search('shock shock').map((c) => c.set_code),
		['6ed', 'pmei'],
	);
});

test('respects the result limit', () => {
	const s = new NameSearch(cards);
	assert.equal(s.search('lightning', 2).length, 2);
	assert.equal(s.size, cards.length);
});

test('parseSetNumber accepts the usual separators and awkward numbers, in lower case', () => {
	assert.deepEqual(parseSetNumber('neo 172'), { setCode: 'neo', number: '172' });
	assert.deepEqual(parseSetNumber('  NEO/172 '), { setCode: 'neo', number: '172' });
	assert.deepEqual(parseSetNumber('neo#172'), { setCode: 'neo', number: '172' });
	assert.deepEqual(parseSetNumber('neo:172'), { setCode: 'neo', number: '172' });
	assert.deepEqual(parseSetNumber('sld-2179'), { setCode: 'sld', number: '2179' });
	assert.deepEqual(parseSetNumber('plst TSP-157'), { setCode: 'plst', number: 'tsp-157' });
	assert.deepEqual(parseSetNumber('pmei 2026-1'), { setCode: 'pmei', number: '2026-1' });
	assert.deepEqual(parseSetNumber('war 213★'), { setCode: 'war', number: '213★' });
	assert.deepEqual(parseSetNumber('unf 1012a'), { setCode: 'unf', number: '1012a' });
	assert.deepEqual(parseSetNumber('m11 14'), { setCode: 'm11', number: '14' }, 'the start of a number');
	assert.equal(parseSetNumber('lightning bolt'), null, 'a set code is at most six characters');
	assert.equal(parseSetNumber('bolt'), null);
	assert.equal(parseSetNumber('m11'), null);
	assert.equal(parseSetNumber('m11146'), null, 'something must separate the two');
	assert.equal(parseSetNumber('plst-tsp'), null, 'a hyphen separates only before a digit');
});

test('a set + number query lists the closest numbers first: as typed, then the fewest characters added, ties in number order, English first within one number', () => {
	// Listed in the reverse of the expected order, so the order of the rows is not what is observed.
	// Plain number order would put 141★ before 146, and plain text order 1400 before 146. The Japanese
	// 140 comes before 146: English first holds within one number, not across a length.
	const rows = [
		meta({ scryfall_id: 'n1400', collector_number: '1400' }),
		meta({ scryfall_id: 'n141star', collector_number: '141★' }),
		meta({ scryfall_id: 'n146', collector_number: '146' }),
		meta({ scryfall_id: 'n140ja', collector_number: '140', lang: 'ja' }),
		meta({ scryfall_id: 'n140', collector_number: '140' }),
		meta({ scryfall_id: 'n14', collector_number: '14' }),
	];
	assert.deepEqual(ids(new NameSearch(rows).search('m11 14')), [
		'n14',
		'n140',
		'n140ja',
		'n146',
		'n141star',
		'n1400',
	]);
});

test('the library search and the card search read a set + number query the same way', () => {
	const rows = [
		meta({ scryfall_id: 'm11-146' }),
		meta({ scryfall_id: 'm11-14', name: 'Armored Ascension', collector_number: '14' }),
		meta({ scryfall_id: 'plst', name: 'Fury Sliver', set_code: 'plst', collector_number: 'TSP-157' }),
		meta({ scryfall_id: 'sld', name: 'Plains', set_code: 'sld', collector_number: '681Φ' }),
		meta({ scryfall_id: 'leg-14', name: 'Chain Lightning', set_code: 'leg', collector_number: '14' }),
		meta({ scryfall_id: 'pmps08', set_code: 'pmps08', collector_number: 'a1_2007' }),
	];
	const index = new NameSearch(rows);
	// The same printings, held in a library: the library search sees a card, not an index row.
	const owned = rows as unknown as CardEntry[];
	const expected: [query: string, found: string[]][] = [
		['m11 146', ['m11-146']],
		['M11/146', ['m11-146']],
		['m11#146', ['m11-146']],
		['m11:146', ['m11-146']],
		['m11-146', ['m11-146']],
		['m11 14', ['m11-14', 'm11-146']],
		['PLST tsp-157', ['plst']],
		['sld 681Φ', ['sld']],
		['pmps08 a1_2007', ['pmps08']],
		['m11 999', []],
		['m11146', []],
	];
	for (const [query, found] of expected) {
		assert.deepEqual(ids(index.search(query)).sort(), found, `card search: ${query}`);
		const inLibrary = searchCards(owned, query.trim().toLowerCase());
		assert.deepEqual(ids(inLibrary).sort(), found, `library search: ${query}`);
	}
});

test('the library search and the card search find a two-faced card by the same typing: either face, or both, and typos on either side of the limit', () => {
	// Delver of Secrets, isd 51: one row per face in the index. The library card carries what the server
	// attaches to it, its face names included.
	const rows = [
		meta({ scryfall_id: 'delver', name: 'Delver of Secrets', set_code: 'isd', collector_number: '51' }),
		meta({ scryfall_id: 'delver', name: 'Insectile Aberration', set_code: 'isd', collector_number: '51' }),
	];
	const index = new NameSearch(rows);
	const owned: CardEntry[] = [
		{
			...rows[0]!,
			card_id: 'c',
			foil: false,
			count: 1,
			created_at: '2026-01-01T00:00:00Z',
			updated_at: '2026-01-01T00:00:00Z',
			has_photo: false,
			...new CardCatalog(rows).attributes('delver'),
		},
	];
	const expected: [query: string, found: boolean][] = [
		['insectile aberration', true],
		['delver of secrets // insectile aberration', true],
		['insectile aberation', true], // one typo
		['insectile abration', true], // two typos in a word of ten letters, as many as it holds
		['insectile abraton', false], // three
	];
	for (const [query, found] of expected) {
		assert.equal(index.search(query).length > 0, found, `card search: ${query}`);
		assert.equal(searchCards(owned, query).length > 0, found, `library search: ${query}`);
	}
});

test('set + number hits come before name matches, and a printing is listed once', () => {
	// Listed in the reverse of the expected order, so the order of the rows is not what is observed.
	const rows = [
		meta({ scryfall_id: 'n2', name: 'Total War 2', set_code: 'leg', collector_number: '3' }),
		meta({ scryfall_id: 'n1', name: 'War 2 Veteran', set_code: 'm11', collector_number: '10' }),
		// Found by its number and by its name: it belongs with the number hits and nowhere else.
		meta({ scryfall_id: 'both', name: 'War 2', set_code: 'war', collector_number: '2', lang: 'ja' }),
		meta({ scryfall_id: 'w2', name: 'Plain Card', set_code: 'war', collector_number: '2' }),
	];
	const s = new NameSearch(rows);
	assert.deepEqual(ids(s.search('war 2')), ['w2', 'both', 'n1', 'n2']);
});

test('set + number lists a two-faced printing once, under its front face', () => {
	// The index holds one row per face under the same id, front face first.
	const s = new NameSearch([
		meta({ scryfall_id: 'sf-dfc', name: 'Fell the Profane', set_code: 'mh3', collector_number: '244' }),
		meta({ scryfall_id: 'sf-dfc', name: 'Fell Mire', set_code: 'mh3', collector_number: '244' }),
	]);
	assert.deepEqual(
		s.search('mh3 244').map((c) => c.name),
		['Fell the Profane'],
	);
});

test('returns the 50 best matches when no limit is given', () => {
	// Sixty printings of one name in one set, highest number first: the 50 rows listed first are not the
	// 50 that rank first.
	const rows = Array.from({ length: 60 }, (_, i) =>
		meta({ scryfall_id: `m${i}`, name: 'Mountain', collector_number: String(59 - i) }),
	);
	const found = new NameSearch(rows).search('mountain');
	assert.equal(found.length, 50);
	assert.equal(found[0]?.collector_number, '0');
	assert.equal(found[49]?.collector_number, '49');
});

test('results carry the public fields only', () => {
	const row = meta({ filename: 'bolt.jpg' });
	const publicFields = {
		scryfall_id: 'sf-bolt',
		name: 'Lightning Bolt',
		set_code: 'm11',
		collector_number: '146',
		artist: 'Christopher Rush',
	};
	const s = new NameSearch([row]);
	assert.deepEqual(s.search('bolt'), [publicFields], 'a name match');
	assert.deepEqual(s.search('m11 146'), [publicFields], 'a set + number hit');
});
