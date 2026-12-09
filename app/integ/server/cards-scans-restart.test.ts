import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { addCard, importCards, library, photos, printing, snapshot, startServer } from '../harness/server.ts';

test('2a.cards.scans.after-restart: after a restart the rows and photos are as they were and has_photo is read back from the folder', async (t) => {
	const first = await startServer(t);
	// Cards with photos, and cards without.
	await addCard(first, (await printing('m11', '146')).scryfall_id);
	await addCard(first, (await printing('zen', '21')).scryfall_id, { foil: true, photo: 'single-zen-21.jpg' });
	await importCards(
		first,
		'Count,Name,Edition,Collector Number\n2,Wings of Aesthir,me2,199\n1,Kor Outfitter,zen,21\n',
	);
	const listed = await library(first);
	await first.stop();
	// And a photo without a row, as a process killed between saving a scan's photo and adding its row leaves.
	const orphan = path.join(first.dataDir, 'scans', 'orphan-0001.jpg');
	fs.copyFileSync(
		path.join(first.dataDir, 'scans', `${listed.find((c) => c.has_photo)!.card_id}.jpg`),
		orphan,
	);
	const before = snapshot(first);

	const server = await startServer(t, { dataDir: first.dataDir });

	assert.deepEqual(snapshot(server), before, 'rows and photos unchanged, the orphan photo too');
	const after = await library(server);
	assert.deepEqual(after, listed, 'every card as before, has_photo included');
	assert.deepEqual(
		after
			.filter((c) => c.has_photo)
			.map((c) => `${c.card_id}.jpg`)
			.sort(),
		photos(server).filter((f) => f !== 'orphan-0001.jpg'),
		'has_photo: exactly the cards whose photo is in the folder',
	);
	// The end-of-route check rightly counts a photo without a card as a fault; this route's state has
	// one on purpose, so it goes before the route ends.
	fs.rmSync(orphan);
});
