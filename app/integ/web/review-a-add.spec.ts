import fs from 'node:fs';
import path from 'node:path';
import type { Page, Response } from '@playwright/test';
import {
	addCard,
	importCards,
	photo,
	photos,
	printing,
	rows,
	type Server,
	snapshot,
} from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * The scanner opened by "Scan a card", its Foil switch pressed first when asked, a photo chosen; once
 * "Match found" is shown, Add pressed. The server's answer to the card the page sent.
 */
async function scanAndAdd(page: Page, file: string, foil = false): Promise<Response> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	if (foil) {
		// At the pick step the scanner's own Foil switch is the one control that is pressed or not.
		await press(scanner.locator('button[aria-pressed]'));
		await expect(scanner.locator('button[aria-pressed]')).toHaveAttribute('aria-pressed', 'true');
	}
	await scanner.locator('input[type=file]').setInputFiles(photo(file));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
	await press(scanner.getByRole('button', { name: 'Add', exact: true }));
	return answered;
}

/** Whether the file stored as `<card id>.jpg` is the photo the page sent. */
function storedAsSent(server: Server, cardId: string, reply: Response): boolean {
	const sent = reply.request().postDataBuffer();
	// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
	return !!sent && fs.readFileSync(path.join(server.dataDir, 'scans', `${cardId}.jpg`)).equals(sent);
}

// Choosing a photo and Add exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.confident.add.foil at ${vp}: with Foil set in the scanner, Add sends foil=1 and answers 201; a foil row is stored with its photo`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);

		const reply = await scanAndAdd(page, 'single-m11-146.jpg', true);

		const sent = new URL(reply.url()).searchParams;
		const id = sent.get('card_id')!;
		expect(sent.get('foil')).toBe('1');
		expect(reply.status()).toBe(201);
		expect(
			rows(server).map((r) => [r.card_id, r.scryfall_id, r.foil, r.count]),
			'one foil row',
		).toEqual([[id, titan.scryfall_id, 1, 1]]);
		expect(photos(server), 'its photo').toEqual([`${id}.jpg`]);
		expect(storedAsSent(server, id, reply), 'the photo, as sent').toBe(true);
	});

	test(`2b.cards.review.confident.add.owned-photo at ${vp}: Add of a printing already owned ×1 with a photo answers 201, merged: that card ×2 with the newest added date, no new row; it keeps its photo and no file is written`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const { card: owner } = await addCard(server, titan.scryfall_id);
		const before = snapshot(server);
		const page = await open(server, vp);

		const reply = await scanAndAdd(page, 'single-m11-146.jpg');

		expect(reply.status()).toBe(201);
		const body = await reply.json();
		expect([body.merged, body.card.card_id, body.card.count], 'merged into the owner').toEqual([
			true,
			owner.card_id,
			2,
		]);
		const held = rows(server);
		expect(held.map((r) => [r.card_id, r.scryfall_id, r.foil, r.count])).toEqual([
			[owner.card_id, titan.scryfall_id, 0, 2],
		]);
		expect(held[0]!.created_at > owner.created_at, 'the newest added date').toBe(true);
		expect(snapshot(server).photos, 'its own photo, and no other file').toEqual(before.photos);
	});

	test(`2b.cards.review.confident.add.owned-nophoto at ${vp}: Add of a printing owned ×2 without a photo (imported) answers 201, merged: that card ×3, and the scan's photo is stored under its card id`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await importCards(server, 'Count,Name,Edition,Collector Number\n2,Kor Outfitter,zen,21\n');
		const [owner] = rows(server);
		expect(photos(server), 'no photo yet').toEqual([]);
		const page = await open(server, vp);

		const reply = await scanAndAdd(page, 'single-zen-21.jpg');

		expect(reply.status()).toBe(201);
		const body = await reply.json();
		expect([body.merged, body.card.card_id, body.card.count], 'merged into the owner').toEqual([
			true,
			owner!.card_id,
			3,
		]);
		expect(rows(server).map((r) => [r.card_id, r.scryfall_id, r.foil, r.count])).toEqual([
			[owner!.card_id, kor.scryfall_id, 0, 3],
		]);
		expect(photos(server), "the owner's photo now").toEqual([`${owner!.card_id}.jpg`]);
		expect(storedAsSent(server, owner!.card_id, reply), 'the scan, as sent').toBe(true);
	});
}
