import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
	addCard,
	generatedIndex,
	photo,
	printing,
	request,
	snapshot,
	startServer,
} from '../harness/server.ts';

test('2a.cards.add.printing-held-not-in-index: a printing the library holds but the index does not is refused with 400 and nothing changes', async (t) => {
	const titan = await printing('m11', '146');
	const first = await startServer(t);
	// G1 and G2: the printing held in both foils, scanned while the index had it.
	await addCard(first, titan.scryfall_id);
	await addCard(first, titan.scryfall_id, { foil: true });
	await first.stop();
	// Then the index is replaced by one without that printing (an older bundle unpacked) and the
	// server started again on the same library.
	const older = await generatedIndex({ printings: ['zen 21', 'neo 172'] });
	fs.rmSync(path.join(first.dataDir, 'index'));
	fs.symlinkSync(older, path.join(first.dataDir, 'index'));
	const server = await startServer(t, { dataDir: first.dataDir });
	const before = snapshot(server);

	const reply = await request(
		server,
		`/api/cards?card_id=${randomUUID()}&scryfall_id=${titan.scryfall_id}&foil=0`,
		{
			method: 'POST',
			headers: { 'content-type': 'image/jpeg' },
			body: fs.readFileSync(photo('single-m11-146.jpg')),
		},
	);

	// README, Keeping it running: cards from a set the index does not know cannot be added until
	// the index is refreshed.
	assert.equal(reply.status, 400);
	assert.deepEqual([typeof reply.body.error, reply.body.status], ['string', 400], 'the JSON error shape');
	assert.deepEqual(snapshot(server), before, 'G1 and G2 unchanged, nothing stored');
});
