import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import {
	addCard,
	importCards,
	printing,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

// `set` makes an existing card's count the file's, so re-importing changes nothing; `add` adds the
// file's copies (shared/api.ts, ImportMode; README.md, Using the app). In set mode the added date moves
// only when copies were gained and a row whose count did not change is not touched (upsert-set.sql); in
// add mode the card takes the newer added date (upsert.sql).

/** POST /api/import with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string, mode: 'set' | 'add') {
	return request(server, `/api/import?mode=${mode}`, {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

// 17 rows, 12 cards, 3 rows the index does not know (two with one name).
const FILE = `"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"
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
"1","1","Nonexistent Card","zzz","Near Mint","English","","","","1","False","False",""
"1","1","Ghost, of ""m11""","m11","Near Mint","English","","","","999","False","False",""
"1","1","Ghost, of ""m11""","m11","Near Mint","English","","","","998","False","False",""
"1","1","Future Card","fdn","Near Mint","English","","","2099-01-01 00:00:00.000000","1","False","False",""
`;
const FILE_REPLY = { rows: 17, added: 0, updated: 12, unmatched: 3 };
const FILE_UNKNOWN = ['Ghost, of "m11"', 'Nonexistent Card'];
/** An export of the library: every card once, each known. */
const EXPORT_REPLY = { rows: 12, added: 0, updated: 12, unmatched: 0, unmatched_names: [] };

async function fromFile(t: TestContext): Promise<Server> {
	const server = await startServer(t);
	await importCards(server, FILE);
	return server;
}

/** The library's Moxfield export, as Settings downloads it. */
async function moxfieldExport(server: Server): Promise<string> {
	const reply = await request(server, '/api/export?format=moxfield');
	assert.equal(reply.status, 200);
	return reply.body;
}

/** Each row of a Moxfield export (every field quoted) by set, number and foil: its Count and Last Modified (ISO). */
function exportRows(file: string): Map<string, { count: number; modified: string }> {
	const out = new Map<string, { count: number; modified: string }>();
	for (const line of file.trim().split('\n').slice(1)) {
		// Count, Tradelist Count, Name, Edition, Condition, Language, Foil, Tags, Last Modified, Collector Number, ...
		const f = line.slice(1, -1).split('","');
		const [date, time] = f[8]!.split(' ');
		out.set(`${f[3]}|${f[9]}|${f[6] ? 1 : 0}`, {
			count: Number(f[0]),
			modified: `${date}T${time!.slice(0, 12)}Z`,
		});
	}
	return out;
}
const keyOf = (r: { set_code: string | null; collector_number: string | null; foil: number }) =>
	`${r.set_code}|${r.collector_number}|${r.foil}`;

test("2a.import.order.export-then-import-set: the library's own Moxfield export in set mode confirms every card and changes nothing", async (t) => {
	const server = await fromFile(t);
	const file = await moxfieldExport(server);
	const before = rows(server);

	const reply = await post(server, file, 'set');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, EXPORT_REPLY);
	assert.deepEqual(rows(server), before, 'counts, created_at and updated_at as they were');
});

test("2a.import.order.export-then-import-add: the same export in add mode doubles every count; created_at the newer of the card's and the file's Last Modified; updated_at moves", async (t) => {
	const server = await fromFile(t);
	const file = await moxfieldExport(server);
	await importCards(server, file, 'set'); // the set-mode round trip
	const before = rows(server);
	const inFile = exportRows(file);
	const from = new Date().toISOString();

	const reply = await post(server, file, 'add');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, EXPORT_REPLY);
	const after = rows(server);
	assert.deepEqual(
		after.map((r) => [r.card_id, r.count]),
		before.map((r) => [r.card_id, 2 * r.count]),
		'every count doubled',
	);
	for (const [i, r] of after.entries()) {
		const modified = inFile.get(keyOf(r))!.modified;
		const was = before[i]!.created_at;
		assert.equal(
			r.created_at,
			// biome-ignore lint/complexity/useMathMinMax: two ISO timestamps, compared as strings; Math.max would give NaN
			was > modified ? was : modified,
			`${r.name}: the newer of ${was} and ${modified}`,
		);
		assert.ok(r.updated_at >= from, `${r.name}: updated_at ${r.updated_at} moved`);
	}
});

test("2a.import.order.set-after-add-lowers: after an add, the export in set mode puts the counts back to the file's; created_at stays; updated_at moves", async (t) => {
	const server = await fromFile(t);
	const file = await moxfieldExport(server);
	await importCards(server, file, 'set');
	await importCards(server, file, 'add'); // every count doubled
	const before = rows(server);
	const inFile = exportRows(file);
	const from = new Date().toISOString();

	const reply = await post(server, file, 'set');

	assert.equal(reply.status, 200);
	assert.deepEqual(reply.body, EXPORT_REPLY);
	const after = rows(server);
	assert.deepEqual(
		after.map((r) => [r.card_id, r.count, r.created_at]),
		before.map((r) => [r.card_id, inFile.get(keyOf(r))!.count, r.created_at]),
		"the file's counts, the added dates as they were",
	);
	for (const r of after) assert.ok(r.updated_at >= from, `${r.name}: updated_at ${r.updated_at} moved`);
});

test('2a.import.order.same-file-twice-set: the same file again in set mode changes nothing and lists its unknown rows again', async (t) => {
	const server = await fromFile(t);
	const before = rows(server);

	const reply = await post(server, FILE, 'set');

	assert.equal(reply.status, 200);
	const { unmatched_names, ...counts } = reply.body;
	assert.deepEqual(counts, FILE_REPLY);
	assert.deepEqual([...unmatched_names].sort(), FILE_UNKNOWN);
	assert.deepEqual(rows(server), before, 'unchanged');
});

test("2a.import.order.same-file-twice-add: the same file in add mode, twice, adds the file's copies each time", async (t) => {
	const server = await fromFile(t);
	// Imported in set mode, each card holds the file's copies.
	const once = rows(server);

	for (const times of [2, 3]) {
		const reply = await post(server, FILE, 'add');

		assert.equal(reply.status, 200);
		const { unmatched_names, ...counts } = reply.body;
		assert.deepEqual(counts, FILE_REPLY);
		assert.deepEqual([...unmatched_names].sort(), FILE_UNKNOWN);
		assert.deepEqual(
			rows(server).map((r) => [r.card_id, r.count]),
			once.map((r) => [r.card_id, times * r.count]),
			`the file's copies, ${times} times`,
		);
	}
});

test("2a.import.order.export-into-empty-library: another library's Moxfield export into an empty one gives the same printings, foils and counts", async (t) => {
	const source = await startServer(t);
	const scans: [string, string, boolean][] = [
		['m11', '146', false],
		['m11', '146', false],
		['m11', '146', true],
		['me2', '199', true],
		['neo', '172', false],
		['10e', '317★', false],
		['plst', 'XLN-217', false],
	];
	for (const [set, n, foil] of scans) await addCard(source, (await printing(set, n)).scryfall_id, { foil });
	const file = await moxfieldExport(source);
	const empty = await startServer(t);

	const reply = await post(empty, file, 'set');

	assert.equal(reply.status, 200);
	assert.deepEqual([reply.body.rows, reply.body.added, reply.body.updated], [6, 6, 0]);
	const held = (s: Server) =>
		rows(s)
			.map((r) => [r.scryfall_id, r.foil, r.count])
			.sort();
	assert.deepEqual(held(empty), held(source));
});
