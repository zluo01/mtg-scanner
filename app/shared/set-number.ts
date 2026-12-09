/**
 * "Set code + collector number" as typed into a search box. The library
 * search in the browser and the card search on the server both use this,
 * so the same text finds the same printings in either.
 *
 * Accepted: `neo 172`, `neo/172`, `neo#172`, `neo:172`, and `neo-172` (a
 * hyphen only when a digit follows, so `plst tsp-157` keeps its hyphenated
 * number). A set code is 2-6 letters or digits. The number may be only its
 * start, so the results narrow as it is typed.
 */
const SET_NUMBER = /^([a-z0-9]{2,6})(?:[\s/#:]+|-(?=\d))(\S+)$/i;

/** Both parts in lower case. */
export interface SetNumber {
	setCode: string;
	number: string;
}

export function parseSetNumber(query: string): SetNumber | null {
	const m = SET_NUMBER.exec(query.trim());
	return m ? { setCode: m[1]!.toLowerCase(), number: m[2]!.toLowerCase() } : null;
}

/** The same set, and a collector number that starts with what was typed. */
export function matchesSetNumber(
	card: { set_code: string | null; collector_number: string | null },
	wanted: SetNumber,
): boolean {
	return (
		card.set_code?.toLowerCase() === wanted.setCode &&
		(card.collector_number?.toLowerCase().startsWith(wanted.number) ?? false)
	);
}
