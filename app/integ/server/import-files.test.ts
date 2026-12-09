import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf, printing, request, rows, type Server, startServer } from '../harness/server.ts';

// Rows of one printing + foil are summed into one card, each card takes the printing's canonical name,
// set and number, and unknown rows are skipped and listed (moxfield.ts, header; shared/api.ts,
// ImportResponse and ImportMode; README.md, Using the app; Phase 5, Import and export).

/** POST /api/import with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string, mode: 'set' | 'add' = 'set') {
	return request(server, `/api/import?mode=${mode}`, {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';

test("2a.import.mode.add-on-empty: add mode on an empty library creates the card with the file's count", async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');

	const reply = await post(server, `${HEAD}2,Inferno Titan,m11,146,`, 'add');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 1, added: 1, updated: 0, unmatched: 0, unmatched_names: [] });
	assert.deepEqual(
		rows(server).map((r) => [r.scryfall_id, r.foil, r.count]),
		[[titan.scryfall_id, 0, 2]],
	);
});

test('2a.import.class.large-file: 5,000 rows over 100 printings, every other row foil, are summed per printing + foil', async (t) => {
	const server = await startServer(t);
	const numbers = Array.from({ length: 50 }, (_, i) => String(i + 1));
	const hundred = await Promise.all(['m11', 'zen'].flatMap((set) => numbers.map((n) => printing(set, n))));
	// Row i: printing i % 100, foil when i is odd. With an even number of printings each printing has
	// the same foil on all of its 50 rows.
	const lines = Array.from({ length: 5000 }, (_, i) => {
		const p = hundred[i % 100]!;
		return `1,"${p.name.replaceAll('"', '""')}",${p.set_code},${p.collector_number},${i % 2 ? 'foil' : ''}`;
	});

	const reply = await post(server, `${HEAD}${lines.join('\n')}\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, { rows: 5000, added: 100, updated: 0, unmatched: 0, unmatched_names: [] });
	assert.deepEqual(
		rows(server)
			.map((r) => [r.scryfall_id, r.foil, r.count])
			.sort(),
		hundred.map((p, k) => [p.scryfall_id, k % 2, 50]).sort(),
		'100 cards of 50 copies each',
	);
});

// A real collection's quirks: one printing on two rows (its set once in capitals) and in foil, an
// etched row, a two-faced card named "Front // Back", names with a comma, quotes and a line break,
// numbers with a star, a hyphen and a renumbering, languages, and three rows the index does not know,
// two of them with one name.
const MIXED = `"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"
"2","2","Inferno Titan","m11","Near Mint","English","","","2026-09-01 00:24:01.653000","146","False","False",""
"3","3","Inferno Titan","M11","Near Mint","English","","","2026-09-02 10:00:00.000000","146","False","False",""
"1","1","Inferno Titan","m11","Near Mint","English","foil","","2026-09-03T12:00:00","146","False","False",""
"1","1","Azusa's Many Journeys // Likeness of the Seeker","neo","Near Mint","English","","","2026-09-04 00:00:00","172","False","False",""
"1","1","Narset, Parter of Veils","blc","Near Mint","English","","","yesterday","76","False","False",""
"1","1","Henzie ""Toolbox"" Torre","ncc","Near Mint","English","","","","2","False","False",""
"1","1","Colossus of Sardia","10e","Near Mint","English","etched","","2026-13-45 00:00:00","317★","False","False",""
"1","1","Admiral Beckett Brass","PLST","Near Mint","English","","","","xln-217","False","False",""
"1","1","Command Tower","pmei","Near Mint","English","","","","2026-01","False","False",""
"1","1","Command Tower","pmei","Near Mint","English","","","","2026-1","False","False",""
"1","1","Wings of
Aesthir","me2","Near Mint","Japanese","","","","199","False","False",""
"1","1","Mountain","neo","Near Mint","English","","","","299","False","False",""
"1","1","Obyra","woe","Near Mint","Klingon","","","","63","False","False",""
"9999","9999","Kor Outfitter","zen","Near Mint","English","","","","21","False","False",""
"9999","9999","Kor Outfitter","zen","Near Mint","English","","","","21","False","False",""
"1","1","Nonexistent Card","zzz","Near Mint","English","","","","1","False","False",""
"1","1","Ghost, of ""m11""","m11","Near Mint","English","","","","999","False","False",""
"1","1","Ghost, of ""m11""","m11","Near Mint","English","","","","998","False","False",""
"1","1","Future Card","fdn","Near Mint","English","","","2099-01-01 00:00:00.000000","1","False","False",""
`;

test('2a.import.state.first-set: a mixed file into an empty library: one card per printing + foil, foil apart, unknown rows listed by distinct name, names from the index', async (t) => {
	const server = await startServer(t);
	// Set, number, foil and the file's total. Kor Outfitter's two rows sum past 9999, a case the owner
	// left with nothing stated (2a.import.limit.sum-past-9999), so its count is not asserted.
	const cards: [string, string, number, number | null][] = [
		['m11', '146', 0, 5],
		['m11', '146', 1, 1],
		['neo', '172', 0, 1],
		['blc', '76', 0, 1],
		['ncc', '2', 0, 1],
		['10e', '317★', 1, 1],
		['plst', 'XLN-217', 0, 1],
		['pmei', '2026-1', 0, 2],
		['me2', '199', 0, 1],
		['neo', '299', 0, 1],
		['woe', '63', 0, 1],
		['zen', '21', 0, null],
		['fdn', '1', 0, 1],
	];
	const want = await Promise.all(
		cards.map(async ([set, n, foil, count]) => [(await printing(set, n)).scryfall_id, foil, count]),
	);

	const reply = await post(server, MIXED);

	assert.equal(reply.status, 200);
	assert.deepEqual(
		{ ...reply.body, unmatched_names: [...reply.body.unmatched_names].sort() },
		{
			rows: 19,
			added: 13,
			updated: 0,
			unmatched: 3,
			unmatched_names: ['Ghost, of "m11"', 'Nonexistent Card'],
		},
	);
	const stored = rows(server);
	assert.deepEqual(
		stored.map((r) => [r.scryfall_id, r.foil, r.set_code === 'zen' ? null : r.count]).sort(),
		want.sort(),
		'one card per printing + foil, the rows of each summed',
	);
	const { byId } = await indexOf();
	for (const r of stored) {
		assert.ok(
			byId
				.get(r.scryfall_id!)!
				.some(
					(p) =>
						[p.name, p.set_code, p.collector_number].join('|') ===
						[r.name, r.set_code, r.collector_number].join('|'),
				),
			`${r.name} ${r.set_code} ${r.collector_number}: the printing's own name, set and number`,
		);
	}
});
