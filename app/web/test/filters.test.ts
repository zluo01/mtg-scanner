import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEntry } from '../../shared/api.ts';
import {
	activeChips,
	activeFilterCount,
	applyView,
	artistOptions,
	DEFAULT_VIEW,
	EMPTY_FILTERS,
	manaBucket,
	matchesFilters,
	parseView,
	RARITIES,
	SORT_OPTIONS,
	searchCards,
	serializeView,
	setOptions,
	type View,
} from '../src/lib/filters.ts';

let n = 0;
const card = (o: Partial<CardEntry>): CardEntry => ({
	card_id: `c${++n}`,
	scryfall_id: 'sf',
	name: 'Card',
	set_code: 'zen',
	collector_number: '1',
	foil: false,
	count: 1,
	created_at: `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`,
	updated_at: '2026-01-01T00:00:00Z',
	has_photo: true,
	artist: 'Kieran Yanner',
	type_line: 'Creature — Kor Soldier',
	rarity: 'common',
	set_name: 'Zendikar',
	colors: 'W',
	mana_value: 2,
	released_at: '2009-10-02',
	face_names: null,
	...o,
});

const bolt = card({
	name: 'Lightning Bolt',
	set_code: 'm11',
	set_name: 'Magic 2011',
	type_line: 'Instant',
	colors: 'R',
	mana_value: 1,
	artist: 'Christopher Rush',
	released_at: '2010-07-16',
});
const kor = card({ name: 'Kor Outfitter', foil: true, count: 3 });
const gold = card({
	name: 'Gold Card',
	colors: 'WU',
	mana_value: 7,
	rarity: 'mythic',
	type_line: 'Legendary Artifact Creature — Golem',
});
const land = card({
	name: 'Forest',
	colors: '',
	mana_value: 0,
	type_line: 'Basic Land — Forest',
	rarity: 'common',
});
/**
 * A card whose printing the index no longer holds: the row is there, its attributes are not. It has no set
 * code either; the set facet, search and set option tests rely on that.
 */
const vanished = card({
	name: 'Vanished Promo',
	scryfall_id: 'sf-gone',
	set_code: null,
	artist: null,
	type_line: null,
	rarity: null,
	set_name: null,
	colors: null,
	mana_value: null,
	released_at: null,
});
const all = [bolt, kor, gold, land, vanished];

test('URL round trip', () => {
	const view = parseView(
		'?q=bolt&sort=mana&set=m11,zen&rarity=rare&type=creature,legendary&artist=Kieran+Yanner&color=W,M&mv=2,6%2B&foil=foil&copies=multi',
	);
	assert.equal(view.query, 'bolt');
	assert.equal(view.sort, 'mana');
	assert.deepEqual(view.filters.sets, ['m11', 'zen']);
	assert.deepEqual(view.filters.rarities, ['rare']);
	assert.deepEqual(view.filters.types, ['creature', 'legendary']);
	assert.deepEqual(view.filters.artists, ['Kieran Yanner']);
	assert.deepEqual(view.filters.manaValues, ['2', '6+']);
	assert.equal(view.filters.foil, 'foil');
	assert.equal(view.filters.multiples, true);
	assert.equal(parseView(serializeView(view)).filters.colors.join(), 'W,M');
	assert.deepEqual(parseView(serializeView(view)), view);

	// Every field away from its default, with characters the URL has to escape.
	const busy: View = {
		query: 'a&b=c #1 +x é',
		sort: 'rarity',
		filters: {
			sets: ['m11', 'zen'],
			rarities: ['rare'],
			types: ['creature', 'legendary'],
			artists: ['Zoltan Boros & Gabor Szikszai'],
			colors: ['W', 'M'],
			manaValues: ['0', '6+'],
			foil: 'nonfoil',
			multiples: true,
		},
	};
	assert.deepEqual(parseView(serializeView(busy)), busy);
	for (const { value: sort } of SORT_OPTIONS) {
		assert.equal(parseView(serializeView({ ...DEFAULT_VIEW, sort })).sort, sort);
	}
	assert.equal(serializeView({ ...DEFAULT_VIEW, query: 'x' }), '?q=x');
	assert.equal(
		serializeView({ ...DEFAULT_VIEW, filters: { ...EMPTY_FILTERS, manaValues: ['6+'] } }),
		'?mv=6%2B',
	);

	assert.equal(serializeView(DEFAULT_VIEW), '');
	assert.deepEqual(parseView(''), DEFAULT_VIEW);
	assert.equal(parseView('?sort=bogus&foil=maybe').sort, 'date');
	assert.equal(parseView('?foil=maybe').filters.foil, 'any');
});

test('a filter value containing a comma survives the URL round trip', () => {
	// The last value holds the text the comma is escaped to.
	const view: View = {
		...DEFAULT_VIEW,
		filters: { ...EMPTY_FILTERS, artists: ['Doe, Jane', 'Kev Walker', 'A%2CB'] },
	};
	assert.deepEqual(parseView(serializeView(view)), view);
});

test('parseView drops empty list items and reads copies and foil only as the app writes them', () => {
	const view = parseView('?set=,zen,&copies=1&foil=FOIL');
	assert.deepEqual(view.filters.sets, ['zen'], 'empty list items are dropped');
	assert.equal(view.filters.multiples, false, 'only copies=multi turns it on');
	assert.equal(view.filters.foil, 'any', 'foil values are case-sensitive');
});

test('a link saved with the removed "needs identifying" filter opens the whole library', () => {
	assert.deepEqual(parseView('?attention=1'), DEFAULT_VIEW);
});

test('facets combine with OR inside and AND across', () => {
	const f = { ...EMPTY_FILTERS, colors: ['W', 'R'] };
	assert.deepEqual(
		all.filter((c) => matchesFilters(c, f)).map((c) => c.name),
		['Lightning Bolt', 'Kor Outfitter', 'Gold Card'],
	);
	const both = { ...EMPTY_FILTERS, colors: ['W'], rarities: ['mythic'] };
	assert.deepEqual(
		all.filter((c) => matchesFilters(c, both)).map((c) => c.name),
		['Gold Card'],
	);
});

test('colorless and multicolor are their own options', () => {
	assert.deepEqual(
		all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, colors: ['C'] })).map((c) => c.name),
		['Forest'],
	);
	assert.deepEqual(
		all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, colors: ['M'] })).map((c) => c.name),
		['Gold Card'],
	);
});

test('type matches any word of the type line, legendary included', () => {
	const f = (types: string[]) =>
		all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, types })).map((c) => c.name);
	assert.deepEqual(f(['creature']), ['Kor Outfitter', 'Gold Card']);
	assert.deepEqual(f(['legendary']), ['Gold Card']);
	assert.deepEqual(f(['instant', 'land']), ['Lightning Bolt', 'Forest']);
});

test('mana value buckets', () => {
	assert.equal(manaBucket(0), '0');
	assert.equal(manaBucket(0.5), '0');
	assert.equal(manaBucket(2.5), '2');
	assert.equal(manaBucket(5.5), '5', 'the last bucket starts at 6, not above 5');
	assert.equal(manaBucket(6), '6+');
	assert.equal(manaBucket(12), '6+');
	assert.equal(manaBucket(null), null);
	assert.deepEqual(
		all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, manaValues: ['0', '6+'] })).map((c) => c.name),
		['Gold Card', 'Forest'],
	);
});

test('foil and multiples', () => {
	assert.deepEqual(
		all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, foil: 'foil' })).map((c) => c.name),
		['Kor Outfitter'],
	);
	assert.equal(all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, foil: 'nonfoil' })).length, 4);
	assert.deepEqual(
		all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, multiples: true })).map((c) => c.name),
		['Kor Outfitter'],
	);
});

test('set, artist and copies facets keep the matching cards and drop the others', () => {
	const names = (f: Partial<typeof EMPTY_FILTERS>) =>
		all.filter((c) => matchesFilters(c, { ...EMPTY_FILTERS, ...f })).map((c) => c.name);
	assert.deepEqual(names({ sets: ['m11'] }), ['Lightning Bolt']);
	assert.deepEqual(names({ sets: ['m11', 'zen'] }), [
		'Lightning Bolt',
		'Kor Outfitter',
		'Gold Card',
		'Forest',
	]);
	assert.deepEqual(names({ artists: ['Christopher Rush'] }), ['Lightning Bolt']);
	assert.deepEqual(names({ artists: ['Kieran Yanner'] }), ['Kor Outfitter', 'Gold Card', 'Forest']);
	// "More than one copy" starts at two.
	assert.equal(matchesFilters(card({ count: 2 }), { ...EMPTY_FILTERS, multiples: true }), true);
	assert.equal(matchesFilters(card({ count: 1 }), { ...EMPTY_FILTERS, multiples: true }), false);
});

test('attribute facets leave out a card whose printing the index no longer holds', () => {
	for (const f of [
		{ rarities: ['common'] },
		{ types: ['creature'] },
		{ artists: ['Kieran Yanner'] },
		{ colors: ['C'] },
		{ manaValues: ['0'] },
	]) {
		assert.ok(!matchesFilters(vanished, { ...EMPTY_FILTERS, ...f }), JSON.stringify(f));
	}
});

test('search matches names, set codes, set names and set + number, inside the filters', () => {
	const names = (q: string, extra = {}) =>
		applyView(all, { ...DEFAULT_VIEW, query: q, filters: { ...EMPTY_FILTERS, ...extra } }).map((c) => c.name);
	assert.deepEqual(names('or'), ['Forest', 'Kor Outfitter']); // newest first
	assert.deepEqual(names('or', { types: ['land'] }), ['Forest']);
	assert.deepEqual(names('zen'), ['Forest', 'Gold Card', 'Kor Outfitter'], 'set code');
	assert.deepEqual(names('ZE'), ['Forest', 'Gold Card', 'Kor Outfitter'], 'start of a set code');
	assert.deepEqual(names('magic 20'), ['Lightning Bolt'], 'set name');
	assert.deepEqual(names('m11 1'), ['Lightning Bolt'], 'set + number');
	assert.deepEqual(names('M11/1'), ['Lightning Bolt'], 'any separator, any case');
	assert.deepEqual(names('m11 9'), [], 'number must start with it');
	assert.deepEqual(names('zen 1'), ['Forest', 'Gold Card', 'Kor Outfitter'], 'all three are zen #1');
	assert.deepEqual(names('zn'), [], 'a code must start with the query, not merely contain its letters');
	assert.deepEqual(searchCards([vanished], 'zen'), [], 'a card with no set code matches no set');

	// "Magic 2011" contains neither of these, so only the set-code rule can find the card.
	assert.deepEqual(names('m11'), ['Lightning Bolt'], 'set code alone');
	assert.deepEqual(names('M1'), ['Lightning Bolt'], 'start of a set code alone');

	// A code and a number that are longer than the query tell "starts with" from "contains" and "equals".
	const bolt146 = card({
		name: 'Lightning Bolt',
		set_code: 'm11',
		set_name: 'Magic Core Set',
		collector_number: '146',
	});
	for (const q of ['m11 146', 'm11 14', 'm11 1']) assert.deepEqual(searchCards([bolt146], q), [bolt146], q);
	assert.deepEqual(searchCards([bolt146], '11'), [], 'inside the set code, not its start');
	assert.deepEqual(searchCards([bolt146], 'm1 146'), [], 'set + number needs the whole set code');
	assert.deepEqual(searchCards([bolt146], 'm11 46'), [], 'inside the number, not its start');
	assert.deepEqual(searchCards([bolt146], 'm11 147'), [], 'another number');

	// The fewest typos are counted among the cards the filters leave: Mulldrifter, typed right, is filtered
	// out, so Hulldrifter, a typo away, is what the search finds.
	const foilMull = card({ name: 'Mulldrifter', foil: true });
	const hull = card({ name: 'Hulldrifter' });
	assert.deepEqual(
		applyView([foilMull, hull], {
			...DEFAULT_VIEW,
			query: 'mulldrifter',
			filters: { ...EMPTY_FILTERS, foil: 'nonfoil' },
		}),
		[hull],
	);
});

test('set + number takes a hash, a colon or repeated separators, and a hyphenated number', () => {
	const bolt146 = card({
		name: 'Lightning Bolt',
		set_code: 'm11',
		set_name: 'Magic Core Set',
		collector_number: '146',
	});
	for (const q of ['m11#146', 'm11:146', 'm11  146'])
		assert.deepEqual(searchCards([bolt146], q), [bolt146], q);
	const listed = card({ set_code: 'plst', set_name: 'The List', collector_number: 'TSP-157' });
	assert.deepEqual(searchCards([listed], 'plst tsp-157'), [listed]);
	const noNumber = card({ set_code: 'zen', collector_number: null });
	assert.deepEqual(searchCards([noNumber], 'zen 1'), [], 'a card without a number has none to match');
});

// Real names, added oldest first, so the default sort (recently added) lists them newest first. Lightning
// Colt and Hulldrifter are a typo away from Lightning Bolt and Mulldrifter.
const owned = [
	'Lightning Bolt',
	'Lightning Colt',
	'Chain Lightning',
	'Mulldrifter',
	'Hulldrifter',
	'Narset, Parter of Veils',
	"Lim-Dûl's Vault",
].map((name) => card({ name }));
owned.push(card({ name: "Azusa's Many Journeys", set_code: 'neo', set_name: 'Kamigawa: Neon Dynasty' }));
const found = (query: string) => applyView(owned, { ...DEFAULT_VIEW, query }).map((c) => c.name);

test('search reads a name by the card search rule: accents, punctuation and word order do not count, and a small typo is forgiven', () => {
	assert.deepEqual(found('lim dul'), ["Lim-Dûl's Vault"], 'accent and hyphen');
	assert.deepEqual(found('narset parter'), ['Narset, Parter of Veils'], 'comma');
	assert.deepEqual(found('bolt lightning'), ['Lightning Bolt'], 'words in the other order');
	assert.deepEqual(found('mulldriftr'), ['Mulldrifter'], 'a letter left out');
	// A typo in a word only begun is tried only when no whole word matches with one, as in the card search.
	const begun = searchCards([card({ name: 'Bolt Bend' }), card({ name: 'Bolshack Dragon' })], 'bolf');
	assert.deepEqual(
		begun.map((c) => c.name),
		['Bolt Bend'],
	);
});

test('while a search is typed, the grid keeps the order chosen, though the cards shown are not equally close', () => {
	// One typo each; Lightning Colt and Lightning Bolt begin with the word, Chain Lightning has it second and
	// is less close. Recently added, the order chosen, puts Chain Lightning first all the same.
	assert.deepEqual(found('lightnig'), ['Chain Lightning', 'Lightning Colt', 'Lightning Bolt']);
});

test('search finds a two-faced card by either face, or both, as it finds any name; the card keeps its own name, which the sort by name uses', () => {
	const delver = card({
		name: 'Delver of Secrets',
		face_names: ['Delver of Secrets', 'Insectile Aberration'],
	});
	const fell = card({ name: 'Fell the Profane', face_names: ['Fell the Profane', 'Fell Mire'] });
	// A split card the index holds as one row: its name holds both halves, and it has no face names.
	const fireIce = card({ name: 'Fire // Ice' });
	const fog = card({ name: 'Fog' });
	const held = [delver, fell, fireIce, fog];
	const shown = (query: string, sort: View['sort'] = 'date') =>
		applyView(held, { ...DEFAULT_VIEW, query, sort }).map((c) => c.name);
	assert.deepEqual(
		shown('insectile aberration'),
		['Delver of Secrets'],
		'the back face, shown by its own name',
	);
	assert.deepEqual(shown('delver of secrets // insectile aberration'), ['Delver of Secrets'], 'both faces');
	assert.deepEqual(shown('ice'), ['Fire // Ice'], 'either half of a split card');
	// Fell the Profane needs no typo by its back face, so Fire // Ice, a typo away from "mire", is left out.
	assert.deepEqual(shown('mire'), ['Fell the Profane']);
	// A card stored before an index refresh renamed its front face: the name it shows still finds it.
	const renamed = card({ name: 'Old Front', face_names: ['New Front', 'The Back'] });
	assert.deepEqual(searchCards([renamed], 'old front'), [renamed], 'by its own name, not among its faces');
	// By name: Delver of Secrets before Fog, though its back face, Insectile Aberration, would come after.
	assert.deepEqual(shown('', 'name'), ['Delver of Secrets', 'Fell the Profane', 'Fire // Ice', 'Fog']);
});

test('search reads a set name by its words, in any order and punctuation ignored, but forgives no typo there', () => {
	assert.deepEqual(found('kamigawa neon'), ["Azusa's Many Journeys"], 'Kamigawa: Neon Dynasty');
	assert.deepEqual(found('dynasty kamigawa'), ["Azusa's Many Journeys"]);
	assert.deepEqual(found('kamigawa neom'), []);
});

test('a card found by its set code, its set name or its set and number needs no typo, so it shows beside a name holding the same letters', () => {
	const beseech = card({ name: 'Beseech the Mirror', set_code: 'woe', set_name: 'Wilds of Eldraine' });
	const strider = card({ name: 'Woe Strider', set_code: 'thb', set_name: 'Theros Beyond Death' });
	const elves = card({ name: 'Llanowar Elves', set_code: 'dom', set_name: 'Dominaria' });
	const judgment = card({ name: "Dominaria's Judgment", set_code: 'plst', set_name: 'The List' });
	const grace = card({
		name: 'Saving Grace',
		set_code: 'hou',
		set_name: 'Hour of Devastation',
		collector_number: '21',
	});
	const vault = card({ name: 'Vault 21: House Gambit', set_code: 'pip', set_name: 'Fallout' });
	const held = [beseech, strider, elves, judgment, grace, vault];
	assert.deepEqual(searchCards(held, 'woe'), [beseech, strider], 'the set code WOE, and a name');
	assert.deepEqual(searchCards(held, 'dominaria'), [elves, judgment], 'the set name Dominaria, and a name');
	assert.deepEqual(searchCards(held, 'hou 21'), [grace, vault], 'Hour of Devastation 21, and a name');
});

test('sorts', () => {
	const names = (sort: Parameters<typeof applyView>[1]['sort']) =>
		applyView(all, { ...DEFAULT_VIEW, sort }).map((c) => c.name);
	const last = 'Vanished Promo';
	assert.deepEqual(names('date'), [last, 'Forest', 'Gold Card', 'Kor Outfitter', 'Lightning Bolt']);
	assert.deepEqual(names('name'), ['Forest', 'Gold Card', 'Kor Outfitter', 'Lightning Bolt', last]);
	// A card with no release date, mana value or rarity goes to the end.
	assert.deepEqual(names('release'), ['Lightning Bolt', 'Forest', 'Gold Card', 'Kor Outfitter', last]);
	assert.deepEqual(names('mana'), ['Forest', 'Lightning Bolt', 'Kor Outfitter', 'Gold Card', last]);
	assert.deepEqual(names('rarity'), ['Gold Card', 'Forest', 'Kor Outfitter', 'Lightning Bolt', last]);
});

test('the rarity facet offers every rarity Scryfall has and finds a card of each', () => {
	assert.deepEqual([...RARITIES], ['common', 'uncommon', 'rare', 'special', 'mythic', 'bonus']);
	for (const rarity of RARITIES) {
		assert.equal(matchesFilters(card({ rarity }), { ...EMPTY_FILTERS, rarities: [rarity] }), true, rarity);
	}
	assert.equal(
		matchesFilters(card({ rarity: 'special' }), { ...EMPTY_FILTERS, rarities: ['mythic'] }),
		false,
	);
});

test('sort by set code, by rarity with the rarest first, and the name tie-breaks', () => {
	const sorted = (cards: CardEntry[], sort: View['sort']) =>
		applyView(cards, { ...DEFAULT_VIEW, sort }).map((entry) => entry.name);
	const b = card({ name: 'B', set_code: 'zen', rarity: 'uncommon' });
	const a = card({ name: 'A', set_code: 'zen', rarity: 'rare' });
	const c = card({ name: 'C', set_code: 'm11', rarity: 'common' });
	const d = card({ name: 'D', set_code: 'afr', rarity: 'mythic' });
	const s = card({ name: 'S', set_code: 'tsb' });
	// Every card here has a set code: where cards without one belong is not decided.
	assert.deepEqual(sorted([b, a, c, d, s], 'set'), ['D', 'C', 'S', 'A', 'B']);
	// Scryfall's order, rarest first: bonus, mythic, special, rare, uncommon, common; no rarity last.
	const bonus = card({ name: 'Z bonus', rarity: 'bonus' });
	const special = card({ name: 'Y special', rarity: 'special' });
	const none = card({ name: 'A none', rarity: null });
	assert.deepEqual(sorted([none, b, special, a, c, bonus, d], 'rarity'), [
		'Z bonus',
		'D',
		'Y special',
		'A',
		'B',
		'C',
		'A none',
	]);
	// Same mana value: by name.
	const sameMana = [card({ name: 'b', mana_value: 3 }), card({ name: 'a', mana_value: 3 })];
	assert.deepEqual(sorted(sameMana, 'mana'), ['a', 'b']);
});

test('applyView leaves its argument alone and trims the query', () => {
	const cards = [...all];
	const before = cards.map((c) => c.card_id);
	const out = applyView(cards, { ...DEFAULT_VIEW, sort: 'name' });
	assert.notEqual(out, cards);
	assert.notDeepEqual(
		out.map((c) => c.card_id),
		before,
		'the fixture must not already be in name order',
	);
	assert.deepEqual(
		cards.map((c) => c.card_id),
		before,
	);
	assert.equal(applyView([bolt], { ...DEFAULT_VIEW, query: '  BOLT ' }).length, 1);
	assert.equal(applyView(all, { ...DEFAULT_VIEW, query: '   ' }).length, all.length);
});

test('active chips remove one value each', () => {
	const f = {
		...EMPTY_FILTERS,
		colors: ['W', 'R'],
		sets: ['zen'],
		foil: 'foil' as const,
		manaValues: ['6+'],
	};
	const chips = activeChips(f, (code) => (code === 'zen' ? 'Zendikar' : code));
	assert.deepEqual(
		chips.map((c) => c.label),
		['Foil', 'White', 'Red', 'Mana value 6+', 'Zendikar'],
	);
	const red = chips.find((c) => c.key === 'colors:R');
	assert.deepEqual(red?.without, { ...f, colors: ['W'] });
	assert.equal(chips.find((c) => c.key === 'foil')?.without.foil, 'any');
	assert.equal(activeChips({ ...EMPTY_FILTERS, multiples: true }, (c) => c)[0]?.without.multiples, false);
	assert.deepEqual(
		activeChips(EMPTY_FILTERS, (c) => c),
		[],
	);
});

test('active chips cover every facet, in display order', () => {
	const chips = activeChips(
		{
			sets: ['zen'],
			rarities: ['mythic'],
			types: ['legendary'],
			artists: ['Kieran Yanner'],
			colors: ['X', 'C'],
			manaValues: ['0'],
			foil: 'nonfoil',
			multiples: true,
		},
		(code) => `SET:${code}`,
	);
	assert.deepEqual(
		chips.map((c) => c.label),
		[
			'More than one copy',
			'Not foil',
			'X', // a colour letter the app does not know keeps its letter
			'Colorless',
			'Mana value 0',
			'Mythic',
			'Legendary',
			'SET:zen',
			'Kieran Yanner',
		],
	);
});

test('set options list each set in the library once, with its code, name and count', () => {
	assert.deepEqual(setOptions(all), [
		{ value: 'm11', label: 'Magic 2011', count: 1 },
		{ value: 'zen', label: 'Zendikar', count: 3 },
	]);
});

test('artist options list each artist in the library, most frequent first, with the count', () => {
	// The value is what the filter compares with a card's artist, so it is the name as written.
	assert.deepEqual(artistOptions(all), [
		{ value: 'Kieran Yanner', label: 'Kieran Yanner', count: 3 },
		{ value: 'Christopher Rush', label: 'Christopher Rush', count: 1 },
	]);
});

test('set options come out by name and fall back to the code; artists with the same count come out by name', () => {
	// The order by name is neither the order given nor the order by code (m11, neo, xyz).
	const m11 = card({ set_code: 'm11', set_name: 'Magic 2011' });
	const unnamed = card({ set_code: 'xyz', set_name: null });
	const neo = card({ set_code: 'neo', set_name: 'Kamigawa: Neon Dynasty' });
	assert.deepEqual(
		setOptions([m11, unnamed, neo]).map((o) => o.label),
		['Kamigawa: Neon Dynasty', 'Magic 2011', 'XYZ'],
	);
	const byArtist = ['B', 'A', 'C', 'C'].map((artist) => card({ artist }));
	assert.deepEqual(
		artistOptions(byArtist).map((o) => o.label),
		['C', 'A', 'B'],
	);
});

test('the active count is of facets, not of chosen values', () => {
	assert.equal(activeFilterCount(EMPTY_FILTERS), 0);
	assert.equal(activeFilterCount({ ...EMPTY_FILTERS, colors: ['W', 'R', 'G'] }), 1);
	assert.equal(activeFilterCount({ ...EMPTY_FILTERS, multiples: true }), 1);
	assert.equal(activeFilterCount({ ...EMPTY_FILTERS, colors: ['W'], foil: 'foil', multiples: true }), 3);
	assert.equal(
		activeFilterCount({
			sets: ['m11', 'zen'],
			rarities: ['rare', 'mythic'],
			types: ['creature', 'land'],
			artists: ['Kieran Yanner', 'Christopher Rush'],
			colors: ['W', 'R'],
			manaValues: ['0', '6+'],
			foil: 'nonfoil',
			multiples: true,
		}),
		8,
	);
});

test('setOptions names a set the same whichever of its cards is listed first', () => {
	const named = card({ set_code: 'zen', set_name: 'Zendikar' });
	// A card whose printing the index no longer holds: it keeps its set code but has no set name.
	const stale = card({ set_code: 'zen', set_name: null });
	const labels = (cards: CardEntry[]) => setOptions(cards).map((o) => o.label);
	assert.deepEqual(labels([named, stale]), ['Zendikar']);
	assert.deepEqual(labels([stale, named]), ['Zendikar']);
});
