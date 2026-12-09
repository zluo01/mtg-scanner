import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	addCard,
	type Printing,
	printing,
	request,
	rows,
	type Server,
	snapshot,
	startServer,
} from '../harness/server.ts';

/** PUT /api/cards/:id with a JSON body, as the card detail sends it. */
const put = (server: Server, cardId: string, body: unknown) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});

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

/** What of a card follows its printing, and its labels. */
const attributes = (c: Pick<Printing, (typeof ATTRIBUTES)[number]>) => ATTRIBUTES.map((a) => c[a]);
const labels = (c: { name: string; set_code: string | null; collector_number: string | null }) => [
	c.name,
	c.set_code,
	c.collector_number,
];

test('2a.cards.update.printing: a new printing alone changes the id and the attributes that follow it, not the name, set and number; sent with them, all four change', async (t) => {
	const server = await startServer(t);
	const [titan, kor, colossus] = await Promise.all([
		printing('m11', '146'),
		printing('zen', '21'),
		printing('10e', '317★'),
	]);
	const id = (await addCard(server, titan.scryfall_id)).card.card_id;

	const alone = await put(server, id, { scryfall_id: kor.scryfall_id });

	// shared/api.ts, UpdateCardRequest: printing attributes follow scryfall_id; omitted fields are left
	// unchanged (Phase 6, Validation, row 3).
	assert.equal(alone.status, 200);
	assert.deepEqual([alone.body.card.card_id, alone.body.card.scryfall_id], [id, kor.scryfall_id]);
	assert.deepEqual(attributes(alone.body.card), attributes(kor), 'the attributes of zen 21');
	assert.deepEqual(labels(alone.body.card), labels(titan), 'the labels of m11 146 still');

	// What "Wrong card?" sends: the printing with its labels; a number with a star.
	const together = await put(server, id, {
		scryfall_id: colossus.scryfall_id,
		name: colossus.name,
		set_code: colossus.set_code,
		collector_number: colossus.collector_number,
	});

	assert.equal(together.status, 200);
	assert.deepEqual([together.body.card.card_id, together.body.card.scryfall_id], [id, colossus.scryfall_id]);
	assert.deepEqual(attributes(together.body.card), attributes(colossus));
	assert.deepEqual(labels(together.body.card), labels(colossus), 'all four changed');
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.scryfall_id, ...labels(r)]),
		[[id, colossus.scryfall_id, ...labels(colossus)]],
		'as stored',
	);
});

test("2a.cards.update.no-self-fold: a change onto the card's own printing and foil answers 200 with the same card", async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const id = (await addCard(server, titan.scryfall_id)).card.card_id;
	const before = rows(server);

	const reply = await put(server, id, { scryfall_id: titan.scryfall_id, foil: false });

	// shared/api.ts, UpdateCardRequest: a partial update; only a printing + foil another card holds folds.
	assert.equal(reply.status, 200);
	assert.deepEqual([reply.body.card.card_id, reply.body.card.count], [id, 1], 'the same card');
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.scryfall_id, r.foil, r.count, r.created_at]),
		before.map((r) => [r.card_id, r.scryfall_id, r.foil, r.count, r.created_at]),
		'still the one card, as it was',
	);
});

test('2a.cards.update.unknown-card: a change to a card that does not exist answers a non-2xx ErrorResponse and stores nothing', async (t) => {
	const server = await startServer(t);
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	const before = snapshot(server);

	const replies = [
		await put(server, 'nope-1', { count_change: 1 }),
		await put(server, 'nope-1', { scryfall_id: 'ffffffff-0000-4000-8000-000000000001' }),
		await request(server, '/api/cards/nope-1', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: '{"count_change": 1',
		}),
	];

	// shared/api.ts, ErrorResponse: every non-2xx response from /api/* is { error, status }.
	for (const [i, reply] of replies.entries()) {
		const what = ['a copy more', 'an unknown printing', 'invalid JSON'][i];
		assert.ok(reply.status < 200 || reply.status >= 300, `${what}: not a 2xx (${reply.status})`);
		assert.deepEqual(Object.keys(reply.body).sort(), ['error', 'status'], `${what}: the ErrorResponse shape`);
		assert.deepEqual([typeof reply.body.error, reply.body.status], ['string', reply.status], what);
	}
	assert.deepEqual(snapshot(server), before, 'nothing stored');
});
