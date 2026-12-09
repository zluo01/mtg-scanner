import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { printing, request, startServer } from '../harness/server.ts';

// shared/set-number.ts and Phase 5, section 3: "Accepted: neo 172, neo/172, neo#172, neo:172, and
// neo-172 (a hyphen only when a digit follows)"; a set + number query lists those printings first.

/** Sends `q` as the client encodes it (web/src/lib/api.ts) and finds m11 146, Inferno Titan, first. */
async function listsTitanFirst(t: TestContext, q: string): Promise<void> {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const reply = await request(server, `/api/search?q=${encodeURIComponent(q)}`);
	assert.equal(reply.status, 200);
	assert.equal(reply.body.cards[0]?.scryfall_id, titan.scryfall_id, `${q}: Inferno Titan first`);
}

test('2a.search.sn.space: "m11 146" lists m11 146, Inferno Titan, first', (t) =>
	listsTitanFirst(t, 'm11 146'));

test('2a.search.sn.slash: "m11/146" lists m11 146, Inferno Titan, first', (t) =>
	listsTitanFirst(t, 'm11/146'));

test('2a.search.sn.hash: "m11#146", the # encoded, lists m11 146, Inferno Titan, first', (t) =>
	listsTitanFirst(t, 'm11#146'));

test('2a.search.sn.colon: "m11:146" lists m11 146, Inferno Titan, first', (t) =>
	listsTitanFirst(t, 'm11:146'));

test('2a.search.sn.hyphen-before-digit: "m11-146", a hyphen before a digit, lists m11 146, Inferno Titan, first', (t) =>
	listsTitanFirst(t, 'm11-146'));
