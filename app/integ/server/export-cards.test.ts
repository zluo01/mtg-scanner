import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importCards, indexOf, request, rows, startServer } from '../harness/server.ts';

// GET /api/export: the app's full layout and Moxfield's (Phase 5, REST API), on a library
// of awkward cards. The full layout quotes by RFC 4180 and carries the printing's attributes from the
// index and the app's ids (csv.ts; README.md: "the app's full CSV with rarity, colours, mana value and
// ids"). Moxfield's has its 13 columns in its order, every field quoted, Near Mint, English, Tradelist
// Count = Count, the whole name "Front // Back" (csv.ts, libraryToMoxfieldCsv and moxfieldTimestamp; app.ts).

/**
 * Ten cards, imported with their own dates: a name with a comma and one with quotes; a two-faced card
 * (two rows in the index) and an adventure (one row named "A // B"); one printing plain and foil; an
 * etched card (foil); numbers with a star, a letter and a hyphen; a colourless card (Colossus of
 * Sardia); a card the index gives no mana value (A-Unholy Heat); an artist with a comma (Wings of Aesthir).
 */
const LIBRARY = `Count,Name,Edition,Collector Number,Foil,Last Modified
5,Inferno Titan,m11,146,,2026-09-01 10:00:00.000000
1,Inferno Titan,m11,146,foil,2026-09-02 10:00:00.000000
1,"Narset, Parter of Veils",blc,76,,2026-09-03 10:00:00.000000
1,"Henzie ""Toolbox"" Torre",ncc,2,,2026-09-04 10:00:00.000000
1,Azusa's Many Journeys // Likeness of the Seeker,neo,172,,2026-09-05 10:00:00.000000
1,Obyra's Attendants // Desperate Parry,woe,63,,2026-09-06 10:00:00.000000
1,Colossus of Sardia,10e,317★,etched,2026-09-07 10:00:00.000000
1,Admiral Beckett Brass,plst,XLN-217,,2026-09-08 10:00:00.000000
1,A-Unholy Heat,mh2,A-145,,2026-09-09 10:00:00.000000
2,Wings of Aesthir,me2,199,,2026-09-10 10:00:00.000000
`;

/**
 * The records of a CSV file, read strictly by RFC 4180: a field is quoted, a quote inside it doubled,
 * or holds no comma, quote or line break. Anything else fails.
 */
function records(text: string): string[][] {
	const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/y;
	const out: string[][] = [];
	let record: string[] = [];
	while (field.lastIndex < text.length) {
		const at = field.lastIndex;
		const m = field.exec(text);
		if (!m) throw new Error(`not RFC 4180 at ${at}: ${JSON.stringify(text.slice(at, at + 60))}`);
		record.push(m[1] === undefined ? m[2]! : m[1].replaceAll('""', '"'));
		if (m[3] !== ',') {
			out.push(record);
			record = [];
		}
	}
	return out;
}

/** The records under the header, as objects keyed by its columns. */
function table(text: string): { columns: string[]; lines: Record<string, string>[] } {
	const [columns = [], ...rest] = records(text);
	const lines = rest.map((r) => {
		assert.equal(r.length, columns.length, `a field for each column: ${JSON.stringify(r)}`);
		return Object.fromEntries(columns.map((c, i) => [c, r[i]!]));
	});
	return { columns, lines };
}

test('2a.export.full.with-cards: one line per card, quoted by RFC 4180, with the printing’s attributes from the index, foil true or false and the app’s ids', async (t) => {
	const server = await startServer(t);
	await importCards(server, LIBRARY);
	const { byId } = await indexOf();
	const stored = rows(server);

	const reply = await request(server, '/api/export?format=full');

	assert.equal(reply.status, 200);
	const { lines } = table(reply.body);
	assert.deepEqual(
		lines.map((l) => l.card_id).sort(),
		stored.map((r) => r.card_id).sort(),
		'every card once',
	);
	for (const r of stored) {
		// The printing's first row in the index: the front face of a two-faced card.
		const p = byId.get(r.scryfall_id!)![0]!;
		const expected = {
			name: r.name, // as stored: the front face of a two-faced card
			set_code: r.set_code,
			set_name: p.set_name ?? '',
			collector_number: r.collector_number,
			rarity: p.rarity ?? '',
			artist: p.artist ?? '',
			colors: p.colors ?? '',
			mana_value: p.mana_value === null ? '' : String(p.mana_value),
			foil: r.foil ? 'true' : 'false',
			count: String(r.count),
			scryfall_id: r.scryfall_id,
			card_id: r.card_id,
			created_at: r.created_at,
		};
		const line = lines.find((l) => l.card_id === r.card_id)!;
		const exported = Object.fromEntries(Object.keys(expected).map((k) => [k, line[k]]));
		assert.deepEqual(exported, expected, `${r.name} ${r.set_code} ${r.collector_number}`);
	}
});

test("2a.export.moxfield.with-cards: Moxfield's 13 columns, every field quoted, the whole name, Count = Tradelist Count, Near Mint, English, foil or empty, Last Modified from updated_at, Alter and Proxy False", async (t) => {
	const server = await startServer(t);
	await importCards(server, LIBRARY);
	const { byId } = await indexOf();
	const stored = rows(server);

	const reply = await request(server, '/api/export?format=moxfield');

	assert.equal(reply.status, 200);
	const quotedLine = /^"(?:[^"]|"")*"(?:,"(?:[^"]|"")*")*$/;
	for (const line of reply.body.split(/\r?\n/).filter((l: string) => l !== '')) {
		assert.match(line, quotedLine, 'every field quoted');
	}
	const { columns, lines } = table(reply.body);
	assert.deepEqual(columns, [
		'Count',
		'Tradelist Count',
		'Name',
		'Edition',
		'Condition',
		'Language',
		'Foil',
		'Tags',
		'Last Modified',
		'Collector Number',
		'Alter',
		'Proxy',
		'Purchase Price',
	]);
	assert.equal(lines.length, stored.length, 'one line per card');
	for (const r of stored) {
		const foil = r.foil ? 'foil' : '';
		const line = lines.find(
			(l) => l.Edition === r.set_code && l['Collector Number'] === r.collector_number && l.Foil === foil,
		);
		assert.ok(line, `${r.name} ${r.set_code} ${r.collector_number} ${foil}: exported`);
		// "Front // Back" from the faces the index names: a card's distinct names, in the index's order.
		const name = [...new Set(byId.get(r.scryfall_id!)!.map((p) => p.name))].join(' // ');
		// Moxfield's timestamp: `2026-09-01T00:24:01.653Z` is `2026-09-01 00:24:01.653000`.
		const modified = `${r.updated_at.slice(0, 10)} ${r.updated_at.slice(11, 23)}000`;
		assert.deepEqual(
			[
				line.Count,
				line['Tradelist Count'],
				line.Name,
				line.Condition,
				line.Language,
				line['Last Modified'],
				line.Alter,
				line.Proxy,
			],
			[String(r.count), String(r.count), name, 'Near Mint', 'English', modified, 'False', 'False'],
			`${r.name} ${r.set_code} ${r.collector_number} ${foil}`,
		);
	}
});
