import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	generatedIndex,
	newDataDir,
	printing,
	request,
	type Server,
	startServer,
} from '../harness/server.ts';

const PRINTINGS = ['m11 146', 'zen 21', 'neo 172'];

/** The route's requests, and what of each answer does not depend on when or with which id it ran. */
async function answers(server: Server) {
	const titan = await request(server, '/api/search?q=Inferno%20Titan');
	const neo = await request(server, '/api/search?q=neo%20172');
	const imported = await request(server, '/api/import?mode=set', {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: 'Count,Name,Edition,Collector Number,Foil\n1,Inferno Titan,m11,146,\n2,Kor Outfitter,zen,21,\n',
	});
	const listed = await request(server, '/api/library');
	const cards = listed.body.cards.map(
		({ card_id, created_at, updated_at, ...rest }: Record<string, unknown>) => rest,
	);
	return { titan: titan.body, neo: neo.body, imported: imported.body, cards };
}

test('2a.process.metadata.old-names: a metadata file with the older column names (id, set, cmc) loads and gives the same results as the current names', async (t) => {
	const [current, older] = await Promise.all([
		generatedIndex({ printings: PRINTINGS }),
		generatedIndex({
			printings: PRINTINGS,
			rename: { scryfall_id: 'id', set_code: 'set', mana_value: 'cmc' },
		}),
	]);

	const onCurrent = await answers(await startServer(t, { dataDir: newDataDir({ index: current }) }));
	const onOlder = await answers(await startServer(t, { dataDir: newDataDir({ index: older }) }));

	assert.deepEqual(onOlder, onCurrent, 'the same answers as on the current names');
	// And they are the index's own: the printings found, and the attributes, mana value (cmc) included.
	const titan = await printing('m11', '146');
	const kor = await printing('zen', '21');
	assert.deepEqual(
		onOlder.titan.cards.map((c: { scryfall_id: string }) => c.scryfall_id),
		[titan.scryfall_id],
	);
	assert.equal(onOlder.neo.cards[0].scryfall_id, (await printing('neo', '172')).scryfall_id);
	// Imported together, the two share an added date; their order is not stated.
	assert.deepEqual(
		onOlder.cards
			.map((c: Record<string, unknown>) => [c.name, c.set_code, c.collector_number, c.count, c.mana_value])
			.sort(),
		[
			[titan.name, 'm11', '146', 1, titan.mana_value],
			[kor.name, 'zen', '21', 2, kor.mana_value],
		],
	);
});
