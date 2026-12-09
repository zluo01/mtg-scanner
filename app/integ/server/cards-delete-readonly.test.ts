import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { importCards, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.delete.ro-imported: with the photo folder read-only, deleting an imported card, which has no photo, answers 200 { success: true }', async (t) => {
	const server = await startServer(t);
	await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
	const id = rows(server)[0]!.card_id;
	// The photo folder made read-only.
	fs.chmodSync(path.join(server.dataDir, 'scans'), 0o555);

	const reply = await request(server, `/api/cards/${id}`, { method: 'DELETE' });

	// Phase 5, REST API: there is no photo to remove.
	assert.deepEqual([reply.status, reply.body], [200, { success: true }]);
	assert.deepEqual(rows(server), [], 'the card is gone');
});
