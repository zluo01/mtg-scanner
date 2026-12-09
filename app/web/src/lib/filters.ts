/**
 * Library view model: filters, sort, and name search, plus their URL form.
 *
 * Pure functions only (no DOM), so this is unit-tested under Node.
 * Semantics: within one facet the chosen options combine with OR, across
 * facets with AND, and the text search then keeps, of the cards the
 * filters leave, those closest to what was typed (`searchCards`). A card
 * whose printing the index no longer holds has no attributes, so the
 * attribute facets (rarity, type, artist, colour, mana value) leave it out.
 */
import type { CardEntry } from '@shared/api';
import { closeness, closest, NONE, nameWords } from '../../../shared/fuzzy.ts';
import { matchesSetNumber, parseSetNumber } from '../../../shared/set-number.ts';

export type SortKey = 'date' | 'name' | 'set' | 'release' | 'mana' | 'rarity';
export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
	{ value: 'date', label: 'Recently added' },
	{ value: 'name', label: 'Name' },
	{ value: 'set', label: 'Set' },
	{ value: 'release', label: 'Newest set' },
	{ value: 'mana', label: 'Mana value' },
	{ value: 'rarity', label: 'Rarity' },
];

export const COLORS = [
	{ value: 'W', label: 'White' },
	{ value: 'U', label: 'Blue' },
	{ value: 'B', label: 'Black' },
	{ value: 'R', label: 'Red' },
	{ value: 'G', label: 'Green' },
	{ value: 'C', label: 'Colorless' },
	{ value: 'M', label: 'Multicolor' },
] as const;
export type ColorKey = (typeof COLORS)[number]['value'];

/** Every rarity Scryfall has, in its order, most common first. The chips and the Rarity sort both use this list. */
export const RARITIES = ['common', 'uncommon', 'rare', 'special', 'mythic', 'bonus'] as const;
export const TYPES = [
	'creature',
	'instant',
	'sorcery',
	'artifact',
	'enchantment',
	'planeswalker',
	'land',
	'battle',
	'legendary',
] as const;
export const MANA_VALUES = ['0', '1', '2', '3', '4', '5', '6+'] as const;

export type FoilFilter = 'any' | 'foil' | 'nonfoil';

export interface Filters {
	sets: string[];
	rarities: string[];
	types: string[];
	artists: string[];
	colors: string[];
	manaValues: string[];
	foil: FoilFilter;
	/** Only cards with more than one copy. */
	multiples: boolean;
}

export const EMPTY_FILTERS: Filters = {
	sets: [],
	rarities: [],
	types: [],
	artists: [],
	colors: [],
	manaValues: [],
	foil: 'any',
	multiples: false,
};

export interface View {
	query: string;
	sort: SortKey;
	filters: Filters;
}

export const DEFAULT_VIEW: View = { query: '', sort: 'date', filters: EMPTY_FILTERS };

// ------------------------------------------------------------------ URL

const LIST_KEYS: [keyof Filters & string, string][] = [
	['sets', 'set'],
	['rarities', 'rarity'],
	['types', 'type'],
	['artists', 'artist'],
	['colors', 'color'],
	['manaValues', 'mv'],
];

const isSortKey = (v: string | null): v is SortKey => SORT_OPTIONS.some((o) => o.value === v);

// A list is written joined by commas, so a comma inside a value ("Edward P.
// Beard, Jr.") is escaped, and so is the percent sign the escape uses.
const escapeItem = (v: string) => v.replace(/[%,]/g, (c) => (c === ',' ? '%2C' : '%25'));
const unescapeItem = (v: string) => v.replace(/%(2C|25)/g, (_, code) => (code === '2C' ? ',' : '%'));

export function parseView(search: string): View {
	const p = new URLSearchParams(search);
	const filters: Filters = { ...EMPTY_FILTERS };
	for (const [field, key] of LIST_KEYS) {
		const raw = p.get(key);
		(filters[field] as string[]) = raw ? raw.split(',').filter(Boolean).map(unescapeItem) : [];
	}
	const foil = p.get('foil');
	filters.foil = foil === 'foil' || foil === 'nonfoil' ? foil : 'any';
	filters.multiples = p.get('copies') === 'multi';
	const sort = p.get('sort');
	return { query: p.get('q') ?? '', sort: isSortKey(sort) ? sort : 'date', filters };
}

export function serializeView(view: View): string {
	const p = new URLSearchParams();
	if (view.query) p.set('q', view.query);
	if (view.sort !== 'date') p.set('sort', view.sort);
	for (const [field, key] of LIST_KEYS) {
		const list = view.filters[field] as string[];
		if (list.length > 0) p.set(key, list.map(escapeItem).join(','));
	}
	if (view.filters.foil !== 'any') p.set('foil', view.filters.foil);
	if (view.filters.multiples) p.set('copies', 'multi');
	const s = p.toString();
	return s ? `?${s}` : '';
}

/** Number of active filter facets (what the toolbar badge shows). */
export function activeFilterCount(f: Filters): number {
	let n = 0;
	for (const [field] of LIST_KEYS) if ((f[field] as string[]).length > 0) n++;
	if (f.foil !== 'any') n++;
	if (f.multiples) n++;
	return n;
}

/** One removable chip per active filter value, in display order. */
export interface ActiveChip {
	key: string;
	label: string;
	/** The filters with this one value removed. */
	without: Filters;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function activeChips(f: Filters, setName: (code: string) => string): ActiveChip[] {
	const chips: ActiveChip[] = [];
	if (f.multiples)
		chips.push({ key: 'multiples', label: 'More than one copy', without: { ...f, multiples: false } });
	if (f.foil !== 'any')
		chips.push({
			key: 'foil',
			label: f.foil === 'foil' ? 'Foil' : 'Not foil',
			without: { ...f, foil: 'any' },
		});
	const list = (field: keyof Filters & string, label: (v: string) => string) => {
		for (const v of f[field] as string[]) {
			chips.push({
				key: `${field}:${v}`,
				label: label(v),
				without: { ...f, [field]: (f[field] as string[]).filter((x) => x !== v) },
			});
		}
	};
	list('colors', (v) => COLORS.find((c) => c.value === v)?.label ?? v);
	list('manaValues', (v) => `Mana value ${v}`);
	list('rarities', capitalize);
	list('types', capitalize);
	list('sets', setName);
	list('artists', (v) => v);
	return chips;
}

// ------------------------------------------------------------- matching

export function manaBucket(value: number | null): string | null {
	if (value === null) return null;
	return value >= 6 ? '6+' : String(Math.floor(value));
}

function matchesColor(colors: string | null, wanted: string[]): boolean {
	if (colors === null) return false;
	return wanted.some((c) => {
		if (c === 'C') return colors === '';
		if (c === 'M') return colors.length >= 2;
		return colors.includes(c);
	});
}

function matchesType(typeLine: string | null, wanted: string[]): boolean {
	if (typeLine === null) return false;
	const lower = typeLine.toLowerCase();
	return wanted.some((t) => lower.includes(t));
}

export function matchesFilters(card: CardEntry, f: Filters): boolean {
	if (f.multiples && card.count < 2) return false;
	if (f.foil === 'foil' && !card.foil) return false;
	if (f.foil === 'nonfoil' && card.foil) return false;
	if (f.sets.length > 0 && !(card.set_code && f.sets.includes(card.set_code))) return false;
	if (f.rarities.length > 0 && !(card.rarity && f.rarities.includes(card.rarity))) return false;
	if (f.types.length > 0 && !matchesType(card.type_line, f.types)) return false;
	if (f.artists.length > 0 && !(card.artist && f.artists.includes(card.artist))) return false;
	if (f.colors.length > 0 && !matchesColor(card.colors, f.colors)) return false;
	if (f.manaValues.length > 0) {
		const b = manaBucket(card.mana_value);
		if (b === null || !f.manaValues.includes(b)) return false;
	}
	return true;
}

// ------------------------------------------------------------------ sort

/** Rarest first; a card with no rarity goes last. */
const rarityRank = (rarity: string | null): number => {
	const i = (RARITIES as readonly string[]).indexOf(rarity ?? '');
	return i < 0 ? RARITIES.length : RARITIES.length - 1 - i;
};
const byName = (a: CardEntry, b: CardEntry) => a.name.localeCompare(b.name);

export function compareCards(sort: SortKey): (a: CardEntry, b: CardEntry) => number {
	switch (sort) {
		case 'name':
			return byName;
		case 'set':
			return (a, b) => (a.set_code ?? '').localeCompare(b.set_code ?? '') || byName(a, b);
		case 'release':
			// Newest set first; unknown release dates last.
			return (a, b) => (b.released_at ?? '').localeCompare(a.released_at ?? '') || byName(a, b);
		case 'mana':
			return (a, b) =>
				(a.mana_value ?? Number.POSITIVE_INFINITY) - (b.mana_value ?? Number.POSITIVE_INFINITY) ||
				byName(a, b);
		case 'rarity':
			return (a, b) => rarityRank(a.rarity) - rarityRank(b.rarity) || byName(a, b);
		default:
			return (a, b) => b.created_at.localeCompare(a.created_at);
	}
}

/** The words of each card name and set name met, kept between keystrokes. */
const known = new Map<string, string[]>();
function wordsOf(text: string): string[] {
	const words = known.get(text) ?? nameWords(text);
	known.set(text, words);
	return words;
}

/**
 * The text search: the card's name, and for a two-faced card each face's name and both joined, as the
 * card search reads a printing's names (`shared/fuzzy.ts`); or a set code (whole or its start), the set
 * name by the same rule without typos, or a set code followed by a collector number
 * (`shared/set-number.ts`), none of which needs a typo. Of the cards that match, those needing the
 * fewest typos are kept, so a name typed right is never joined by the names a typo away from it. `q` is
 * trimmed and lower-cased.
 */
export function searchCards(cards: CardEntry[], q: string): CardEntry[] {
	if (!q) return cards;
	const wanted = parseSetNumber(q);
	const typed = nameWords(q);
	const found = closest(q, cards, (card, match) => {
		if (card.set_code?.toLowerCase().startsWith(q) || (wanted && matchesSetNumber(card, wanted))) return 0;
		if (card.set_name && closeness(typed, wordsOf(card.set_name), 0) < NONE) return 0;
		const faces = card.face_names;
		const names = faces ? [card.name, ...faces, faces.join(' // ')] : [card.name];
		return Math.min(...names.map((name) => match(wordsOf(name))));
	});
	return found.map(([card]) => card);
}

/** Filters, then text search, then sort. Returns a new array. */
export function applyView(cards: CardEntry[], view: View): CardEntry[] {
	const scoped = cards.filter((card) => matchesFilters(card, view.filters));
	return searchCards(scoped, view.query.trim().toLowerCase()).sort(compareCards(view.sort));
}

// ---------------------------------------------------------------- facets

export interface FacetOption {
	value: string;
	label: string;
	count: number;
}

const countBy = (cards: CardEntry[], key: (c: CardEntry) => string | null, label: (v: string) => string) => {
	const map = new Map<string, FacetOption>();
	for (const c of cards) {
		const v = key(c);
		if (!v) continue;
		const cur = map.get(v);
		if (cur) cur.count++;
		else map.set(v, { value: v, label: label(v), count: 1 });
	}
	return [...map.values()];
};

/** Sets present in the library, by set name, with counts. */
export function setOptions(cards: CardEntry[]): FacetOption[] {
	// The name comes from any card of the set that has one; a printing the index no longer holds has none.
	const names = new Map<string, string>();
	for (const c of cards) if (c.set_code && c.set_name) names.set(c.set_code, c.set_name);
	return countBy(
		cards,
		(c) => c.set_code,
		(v) => names.get(v) ?? v.toUpperCase(),
	).sort((a, b) => a.label.localeCompare(b.label));
}

/** Artists present in the library, most frequent first. */
export function artistOptions(cards: CardEntry[]): FacetOption[] {
	return countBy(
		cards,
		(c) => c.artist,
		(v) => v,
	).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
