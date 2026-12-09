/**
 * The name rule of both searches: the card search ranks with it, the library search filters with it.
 * Case, accents and punctuation do not count, typed words come in any order, and a typed word may hold
 * a small typo. Every number here was measured on the real index (docs/phase6-validator.md, decision 14).
 */

/** A name or a query as words: accents, case, apostrophes and periods ("Ph.D.") gone; split at any other mark. */
export function nameWords(text: string): string[] {
	const decomposed = text.replace(/['‘’ʼ`´.]/g, '').normalize('NFKD');
	const plain = decomposed.replace(/\p{M}/gu, '').toLowerCase();
	return plain.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Typos a typed word may hold, by its length. */
export const typosAllowed = (length: number): number => (length >= 6 ? 2 : length >= 4 ? 1 : 0);

/** No match. As a cost its kind is 3, which no word-for-word reading accepts. */
export const NONE = 99;
const table: [number[], number[], number[]] = [[], [], []];

/** Typos (a letter left out, added or replaced, two swapped) from `typed` to `word`, or to a start of it. */
function typos(typed: string, word: string, max: number, begun: boolean): number {
	const width = begun ? Math.min(word.length, typed.length + max) : word.length;
	if (Math.abs(typed.length - width) > max) return NONE;
	let [before, above, row] = table;
	for (let j = 0; j <= width; j++) above[j] = j;
	for (let i = 1; i <= typed.length; i++) {
		row[0] = i;
		let least = i;
		for (let j = 1; j <= width; j++) {
			const kept = above[j - 1]! + (typed[i - 1] === word[j - 1] ? 0 : 1);
			const swapped = i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1];
			row[j] = Math.min(above[j]! + 1, row[j - 1]! + 1, kept, swapped ? before[j - 2]! + 1 : kept);
			least = Math.min(least, row[j]!);
		}
		if (least > max) return NONE;
		[before, above, row] = [above, row, before];
	}
	const fewest = begun ? Math.min(...above.slice(0, width + 1)) : above[width]!;
	return fewest > max ? NONE : fewest;
}

/** A typed word against a word of the name: 0 the whole word, 1 its start, 2 inside it; 4 more for a typo. */
function wordCost(typed: string, word: string, max: number, begun: boolean): number {
	const at = word.indexOf(typed);
	if (at >= 0) return at > 0 ? 2 : word.length > typed.length ? 1 : 0;
	if (max === 0) return NONE;
	const start = begun ? typos(typed, word, max, true) * 4 + 1 : NONE;
	return Math.min(NONE, typos(typed, word, max, false) * 4, start);
}

/**
 * How close a name is to the typed words: typos * 4 + kind, lower is closer; NONE when it does not match.
 * Every typed word must match a word of the name, in any order; failing that, the typed letters run
 * together inside the name's (a space or hyphen left out: `limdul`) count as one typo. Kind 0: the whole
 * name, word for word. 1: its first words, the last perhaps only begun. 2: words or their starts, in any
 * order. 3: inside a word. `level` 0: no typo. 1: typos in whole words. 2: also in the last word, if begun.
 */
export function closeness(typed: string[], name: string[], level: number): number {
	const last = typed.length - 1;
	const cost = (i: number, j: number) =>
		wordCost(typed[i]!, name[j]!, level > 0 ? typosAllowed(typed[i]!.length) : 0, level > 1 && i === last);
	let total = last < 0 ? NONE : 0;
	let worst = 0;
	for (let i = 0; i <= last && total < NONE; i++) {
		let best = NONE;
		for (let j = 0; j < name.length && best > 0; j++) best = Math.min(best, cost(i, j));
		total = best === NONE ? NONE : total + (best >> 2);
		worst = Math.max(worst, best & 3);
	}
	if (level > 0 && last >= 0 && total > 1 && name.join('').includes(typed.join(''))) return 4 + 3;
	if (total === NONE) return NONE;
	let placed = 0; // typos word for word: typed word i against the name's word i, the last perhaps its start
	let whole = name.length === typed.length;
	for (let i = 0; i <= last && placed <= total; i++) {
		const here = i < name.length ? cost(i, i) : NONE;
		placed = (here & 3) > (i === last ? 1 : 0) ? NONE : placed + (here >> 2);
		whole &&= (here & 3) === 0;
	}
	return total * 4 + (placed === total ? (whole ? 0 : 1) : worst < 2 ? 2 : 3);
}

/** An item's closeness from that of its names (its faces, its set name); `match` takes a name's words. */
export type Read<T> = (item: T, match: (name: string[]) => number) => number;

/**
 * What both searches show: of `items`, those needing the fewest typos, each with its closeness. Typos are
 * tried only when nothing matches without one, and in a word only begun only when no whole word matches.
 */
export function closest<T>(query: string, items: T[], read: Read<T>): [item: T, closeness: number][] {
	const typed = nameWords(query);
	let found: [T, number][] = [];
	for (let level = 0; level < 3 && found.length === 0; level++) {
		const match = (name: string[]) => closeness(typed, name, level);
		found = items.map((item): [T, number] => [item, read(item, match)]).filter(([, c]) => c < NONE);
	}
	const fewest = found.reduce((least, [, c]) => Math.min(least, c >> 2), NONE);
	return found.filter(([, c]) => c >> 2 === fewest);
}
