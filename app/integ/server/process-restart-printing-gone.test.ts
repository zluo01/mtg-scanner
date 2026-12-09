import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { data } from '../harness/config.ts';
import {
	addCard,
	generatedIndex,
	photo,
	printing,
	request,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

// shared/api.ts, CardEntry: the printing attributes are attached from the index on every response and are
// all null when the index no longer holds the printing. README.md, Keeping it running, New sets: the
// library keeps working with an older index; cards it does not know cannot be added until the index is
// refreshed. Phase 5: printing attributes are never stored twice.

const ATTRIBUTES = [
	'artist',
	'type_line',
	'rarity',
	'set_name',
	'colors',
	'mana_value',
	'released_at',
	'face_names',
] as const;

/** POST /api/cards as the review's Add sends it. */
const add = (server: Server, cardId: string, scryfallId: string) =>
	request(server, `/api/cards?card_id=${cardId}&scryfall_id=${scryfallId}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo('single-m11-146.jpg')),
	});

/** The data directory's index/ linked to `index` in place of the one it had. */
function useIndex(dataDir: string, index: string): void {
	fs.rmSync(path.join(dataDir, 'index')); // the link, not the index
	fs.symlinkSync(index, path.join(dataDir, 'index'));
}

test('2a.process.restart.printing-gone: restarted on an index without a printing it holds, the library serves that card with every printing attribute null, takes a copy more and refuses a new scan of it; back on the full index the attributes return, the copies are kept and the scan is taken', async (t) => {
	const titan = await printing('m11', '146');
	const first = await startServer(t);
	await addCard(first, titan.scryfall_id, { cardId: 'r-titan' });
	await addCard(first, titan.scryfall_id); // folds: x2
	await first.stop();
	// An index refresh that dropped Inferno Titan's printing.
	useIndex(first.dataDir, await generatedIndex({ printings: ['zen 21', 'neo 172'] }));

	const older = await startServer(t, { dataDir: first.dataDir });
	const served = await request(older, '/api/cards/r-titan');
	assert.equal(served.status, 200, 'still served');
	assert.deepEqual(
		ATTRIBUTES.map((a) => served.body.card[a]),
		ATTRIBUTES.map(() => null),
		'every printing attribute null',
	);
	const more = await request(older, '/api/cards/r-titan', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ count_change: 1 }),
	});
	assert.deepEqual([more.status, more.body.card?.count], [200, 3], 'it keeps working: a copy more');
	const before = snapshot(older);
	const refused = await add(older, 'r-titan-2', titan.scryfall_id);
	assert.equal(refused.status, 400, 'cannot be added while the index does not hold it');
	assert.deepEqual(snapshot(older), before, 'nothing stored');
	await older.stop();

	useIndex(first.dataDir, path.join(data(), 'index'));
	const server = await startServer(t, { dataDir: first.dataDir });

	const back = await request(server, '/api/cards/r-titan');
	assert.deepEqual(
		[back.body.card.count, ...ATTRIBUTES.map((a) => back.body.card[a])],
		[3, ...ATTRIBUTES.map((a) => titan[a])],
		'the copies kept; the attributes the index’s again',
	);
	const taken = await add(server, 'r-titan-2', titan.scryfall_id);
	assert.deepEqual(
		[taken.status, taken.body.merged, taken.body.card?.card_id, taken.body.card?.count],
		[201, true, 'r-titan', 4],
		'the scan taken, into the card held',
	);
});
