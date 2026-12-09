/**
 * Search over the Scryfall reference metadata: names by the rule the
 * library search in the browser uses too (`shared/fuzzy.ts`: case, accents
 * and punctuation do not count, words in any order, a small typo
 * forgiven), and "set code + collector number" (`neo 172`, `NEO/172`,
 * `plst tsp-157`), which finds a printing in any language without knowing
 * its English name (`shared/set-number.ts`, shared the same way).
 *
 * Each printing is listed once: the first row the index holds for its id
 * stands for it (front face, first number: the row `CardCatalog.get`
 * returns and a scan stores), and it is found by every face name it has
 * and by both joined (`Front // Back`).
 */
import type { ScryfallCard } from '../../shared/api.ts';
import { closest, nameWords } from '../../shared/fuzzy.ts';
import { matchesSetNumber, parseSetNumber } from '../../shared/set-number.ts';
import type { CardMetadata } from './metadata.ts';

export const MAX_RESULTS = 50;
export const MIN_QUERY_LENGTH = 2;

/** A distinct name of the index (a face, or both faces joined) and the printings that bear it. */
interface Name {
	words: string[];
	cards: CardMetadata[];
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Only the public fields leave the server. */
const toResult = (c: CardMetadata): ScryfallCard => ({
	scryfall_id: c.scryfall_id,
	name: c.name,
	set_code: c.set_code,
	collector_number: c.collector_number,
	artist: c.artist,
});

const foreign = (c: CardMetadata) => Number(c.lang !== 'en' && c.lang !== null);

export class NameSearch {
	#rows: CardMetadata[];
	#names: Name[];

	/** Holds references to the shared metadata rows; each distinct name's words are worked out once. */
	constructor(cards: Iterable<CardMetadata>) {
		this.#rows = Array.from(cards);
		// id -> the first row the index holds for it, and every distinct name its rows carry.
		const printings = new Map<string, { card: CardMetadata; names: string[] }>();
		for (const card of this.#rows) {
			const printing = printings.get(card.scryfall_id);
			if (!printing) printings.set(card.scryfall_id, { card, names: [card.name] });
			else if (!printing.names.includes(card.name)) printing.names.push(card.name);
		}
		const byName = new Map<string, Name>();
		for (const { card, names } of printings.values()) {
			for (const name of names.length > 1 ? [...names, names.join(' // ')] : names) {
				const entry = byName.get(name) ?? { words: nameWords(name), cards: [] };
				byName.set(name, entry);
				entry.cards.push(card);
			}
		}
		this.#names = [...byName.values()];
	}

	get size(): number {
		return this.#rows.length;
	}

	/**
	 * A set + number query lists those printings first, the closest first:
	 * the number exactly as typed, then the numbers that add the fewest
	 * characters to it (`14` gives 140 before 1400), ties in number order.
	 * Within one number, English comes before other languages. Then the
	 * names that need the fewest typos, closest first (the whole name, its
	 * first words, words in any order, inside a word); a printing takes the
	 * closest of its names; ties break by name, set, collector number
	 * (numeric-aware).
	 */
	search(query: string, limit = MAX_RESULTS): ScryfallCard[] {
		if (query.trim().length < MIN_QUERY_LENGTH) return [];
		const byNumber = this.#byNumber(query);
		const seen = new Set(byNumber.map((c) => c.scryfall_id));
		const hits = new Map<CardMetadata, number>();
		for (const [name, closeness] of closest(query, this.#names, (name, match) => match(name.words))) {
			for (const card of name.cards) {
				if (!seen.has(card.scryfall_id) && closeness < (hits.get(card) ?? Number.POSITIVE_INFINITY)) {
					hits.set(card, closeness);
				}
			}
		}
		const ranked = [...hits].sort(
			([a, x], [b, y]) =>
				x - y ||
				collator.compare(a.name, b.name) ||
				collator.compare(a.set_code, b.set_code) ||
				collator.compare(a.collector_number, b.collector_number),
		);
		return [...byNumber, ...ranked.map(([card]) => card)].slice(0, limit).map(toResult);
	}

	#byNumber(query: string): CardMetadata[] {
		const wanted = parseSetNumber(query);
		if (!wanted) return [];
		// One row per printing: a two-faced card and a renumbered one have several.
		const found = new Map<string, CardMetadata>();
		for (const card of this.#rows) {
			if (!found.has(card.scryfall_id) && matchesSetNumber(card, wanted)) found.set(card.scryfall_id, card);
		}
		// Every match starts with what was typed, so the characters it adds measure how far off it is.
		const added = (c: CardMetadata) => c.collector_number.length - wanted.number.length;
		return [...found.values()].sort(
			(a, b) =>
				added(a) - added(b) ||
				collator.compare(a.collector_number, b.collector_number) ||
				foreign(a) - foreign(b),
		);
	}
}
