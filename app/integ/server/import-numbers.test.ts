import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Printing, printing, request, rows, type Server, startServer } from '../harness/server.ts';

// Each row names its printing by set code and collector number, looked up in the index; the card takes
// the printing's name, set and number (moxfield.ts, header). The set code is read in any case and the
// number matched case-insensitively (moxfield.ts, MoxfieldRow.set_code; metadata.ts, numberKey).

/** POST /api/import?mode=set with a Moxfield CSV, as the app sends it. */
function post(server: Server, csv: string) {
	return request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
}

const HEAD = 'Count,Name,Edition,Collector Number,Foil\n';

/** Every card stored: its printing, name, set, number and count. */
const held = (server: Server) =>
	rows(server).map((r) => [r.scryfall_id, r.name, r.set_code, r.collector_number, r.count]);
/** One copy of the printing, as the index names it. */
const one = (p: Printing) => [[p.scryfall_id, p.name, p.set_code, p.collector_number, 1]];

test("2a.import.class.set-upper-number-lower: PLST xln-217 is matched, and the card takes the printing's number, XLN-217", async (t) => {
	const server = await startServer(t);
	const admiral = await printing('plst', 'XLN-217');

	const reply = await post(server, `${HEAD}1,Admiral Beckett Brass,PLST,xln-217,\n`);

	assert.equal(reply.status, 200);
	assert.equal(admiral.collector_number, 'XLN-217', 'the index writes the number in capitals');
	assert.deepEqual(held(server), one(admiral));
});

test('2a.import.class.number-star: 10e 317★ is matched to that printing', async (t) => {
	const server = await startServer(t);
	const colossus = await printing('10e', '317★');

	const reply = await post(server, `${HEAD}1,Colossus of Sardia,10e,317★,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(held(server), one(colossus));
});

test('2a.import.class.number-greek: sld 681Φ is matched to that printing', async (t) => {
	const server = await startServer(t);
	const apostle = await printing('sld', '681Φ');

	const reply = await post(server, `${HEAD}1,Shadowborn Apostle,sld,681Φ,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(held(server), one(apostle));
});

test('2a.import.class.number-underscore-six-char-set: pmps08 a1_2007, a quoted name with a comma, is matched to that printing', async (t) => {
	const server = await startServer(t);
	const jaya = await printing('pmps08', 'a1_2007');

	const reply = await post(server, `${HEAD}1,"Jaya Ballard, Task Mage",pmps08,a1_2007,\n`);

	assert.equal(reply.status, 200);
	assert.deepEqual(held(server), one(jaya));
});
