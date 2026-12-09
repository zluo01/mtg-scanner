import fs from 'node:fs';
import path from 'node:path';
import { photo, photos, printing, rows } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

// Choosing a photo and adding the card exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.confident.add at ${vp}: Add stores the scan as a new card with its photo, and the scanner returns to the pick step with a confirmation`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await expect(scanner.getByRole('heading', { name: 'Match found' })).toBeVisible();
		await expect(scanner.getByRole('heading', { name: titan.name })).toBeVisible();

		const sent = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		const reply = await sent;

		const id = new URL(reply.url()).searchParams.get('card_id');
		expect(reply.status()).toBe(201);
		const body = await reply.json();
		expect([body.merged, body.card.card_id, body.card.scryfall_id, body.card.foil]).toEqual([
			false,
			id,
			titan.scryfall_id,
			false,
		]);
		expect(
			rows(server).map((r) => [r.card_id, r.scryfall_id, r.foil, r.count]),
			'one new row',
		).toEqual([[id, titan.scryfall_id, 0, 1]]);
		expect(photos(server), 'one photo, named by its card id').toEqual([`${id}.jpg`]);
		const sentPhoto = reply.request().postDataBuffer();
		// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
		expect(
			sentPhoto && fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(sentPhoto),
			'the photo, as sent',
		).toBe(true);
		await expect(
			scanner.getByRole('button', { name: 'Choose a photo' }),
			'back at the pick step',
		).toBeVisible();
		// The scanner sheet draws the notices shown while it is open (Phase 6, open decision 17); a notice
		// is a button bearing its message. The route gives no wording, so only the card's name is looked for.
		await expect(
			scanner.getByRole('button', { name: titan.name }),
			'a confirmation in the sheet naming the card added',
		).toBeVisible();
	});
}
