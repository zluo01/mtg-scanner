import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
	addCard,
	importCards,
	photo,
	printing,
	raw,
	request,
	rows,
	type Server,
	startServer,
} from '../harness/server.ts';

/** A photo as the browser asks for it: by card id; the bytes come back as sent (`raw` keeps them binary). */
const scan = (server: Server, path: string) => raw(server, `GET ${path} HTTP/1.1`);

const flipToFoil = (server: Server, cardId: string) =>
	request(server, `/api/cards/${cardId}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ foil: true }),
	});

test('2a.cards.scans.photo: a card’s photo is served as stored, private and revalidated, with or without the ?v= the client adds', async (t) => {
	const server = await startServer(t);
	const { card } = await addCard(server, (await printing('m11', '146')).scryfall_id, {
		photo: 'single-m11-146.jpg',
	});
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));

	// web/src/lib/images.ts, userImageUrl: what the client sends.
	for (const target of [
		`/scans/${card.card_id}.jpg`,
		`/scans/${card.card_id}.jpg?v=${encodeURIComponent(card.updated_at)}`,
	]) {
		const reply = await scan(server, target);

		assert.equal(reply.status, 200, target);
		assert.ok(reply.body.equals(jpeg), `${target}: the photo`);
		// Phase 5, REST API: GET /scans/:id.jpg -> photo, "private, must-revalidate".
		const directives = (reply.headers['cache-control'] ?? '').split(',').map((d) => d.trim());
		assert.ok(
			directives.includes('private') && directives.includes('must-revalidate'),
			`${target}: Cache-Control ${reply.headers['cache-control']}`,
		);
	}
});

test('2a.cards.scans.after-fold: a folded card’s photo is gone; the survivor serves its own, or the folded card’s if it had none', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const kor = await printing('zen', '21');
	const ownPhoto = fs.readFileSync(photo('single-zen-21.jpg'));
	const foldedPhoto = fs.readFileSync(photo('single-m11-146.jpg'));
	// Inferno Titan: both cards have a photo. Kor Outfitter: the foil card is imported, without one.
	const titanPlain = (await addCard(server, titan.scryfall_id, { photo: 'single-m11-146.jpg' })).card.card_id;
	const titanFoil = (await addCard(server, titan.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' }))
		.card.card_id;
	const korPlain = (await addCard(server, kor.scryfall_id, { photo: 'single-m11-146.jpg' })).card.card_id;
	await importCards(server, 'Count,Name,Edition,Collector Number,Foil\n1,Kor Outfitter,zen,21,foil\n');
	const korFoil = rows(server).find((r) => r.scryfall_id === kor.scryfall_id && r.foil === 1)!.card_id;

	for (const [folded, survivor, expected, label] of [
		[titanPlain, titanFoil, ownPhoto, 'its own'],
		[korPlain, korFoil, foldedPhoto, 'the folded card’s'],
	] as const) {
		const fold = await flipToFoil(server, folded);
		assert.equal(fold.body.card.card_id, survivor, 'the state: folded into the foil card');

		// Gone: not served. Which status says so is not stated.
		const old = (await scan(server, `/scans/${folded}.jpg`)).status;
		assert.ok(old < 200 || old >= 300, `the folded card’s photo is gone, not a 2xx (${old})`);
		const served = await scan(server, `/scans/${survivor}.jpg`);
		assert.equal(served.status, 200);
		assert.ok(served.body.equals(expected), `the survivor serves ${label}`);
	}
});
