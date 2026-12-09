import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { addCard, importCards, photo, printing, rows } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * A scan of Kor Outfitter (zen 21) that comes back not certain: the server's real answer, with only its
 * confidence set to AMBIGUOUS and its similarity to 0.55 on the way to the page, as the route's state says.
 */
async function bestGuess(page: Page): Promise<Locator> {
	await page.route('**/api/identify', async (route) => {
		const real = await route.fetch();
		await route.fulfill({
			response: real,
			json: { ...(await real.json()), confidence: 'AMBIGUOUS', similarity: 0.55 },
		});
	});
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Best guess');
	return scanner;
}

/** A printing's label, as the review and the search show it. */
const label = (p: { set_code: string; collector_number: string }) =>
	`${p.set_code.toUpperCase()} ${p.collector_number}`;

/** Add pressed, and the server's reply to it. */
async function add(page: Page, scanner: Locator) {
	const sent = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
	await press(scanner.getByRole('button', { name: 'Add', exact: true }));
	return sent;
}

// Wrong card, Search instead, a search result and Add exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.ambiguous.search.pick-add at ${vp}: GN3 14 picked in the best guess's card search becomes the review's printing ("Card chosen", owned x1, adding makes x2); Add folds into the GN3 14 card (201, merged, x2), which gains this photo`, async ({
		server,
		open,
	}) => {
		const gn3 = await printing('gn3', '14');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,gn3,14\n');
		const owner = rows(server)[0]!;
		const page = await open(server, vp);
		const scanner = await bestGuess(page);
		await press(scanner.getByRole('button', { name: 'Wrong card' }));
		await press(scanner.getByRole('button', { name: 'Search instead' }));

		await press(scanner.getByRole('listitem').getByRole('button', { name: label(gn3) }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Card chosen');
		await expect(scanner.getByText(label(gn3), { exact: true }), 'the pick').toBeVisible();
		await expect(scanner.getByText(/already have this card/), 'owned x1, adding makes x2').toHaveText(
			/×1\D+×2\D*$/,
		);
		const reply = await add(page, scanner);

		expect(reply.status()).toBe(201);
		const { merged, card } = await reply.json();
		expect([merged, card.card_id, card.count, card.has_photo], 'folded into GN3 14').toEqual([
			true,
			owner.card_id,
			2,
			true,
		]);
		expect(rows(server).map((r) => [r.card_id, r.scryfall_id, r.count])).toEqual([
			[owner.card_id, gn3.scryfall_id, 2],
		]);
		const sentPhoto = reply.request().postDataBuffer();
		// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
		expect(
			sentPhoto &&
				fs.readFileSync(path.join(server.dataDir, 'scans', `${owner.card_id}.jpg`)).equals(sentPhoto),
			'this photo, under the GN3 14 card',
		).toBe(true);
	});

	test(`2b.cards.review.ambiguous.add at ${vp}: Add on the best guess of Kor Outfitter, owned x3, answers 201 and folds into the owner (merged, x4)`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const owner = (await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' })).card;
		await importCards(server, 'Count,Name,Edition,Collector Number\n2,Kor Outfitter,zen,21\n', 'add');
		const page = await open(server, vp);
		const scanner = await bestGuess(page);

		const reply = await add(page, scanner);

		expect(reply.status()).toBe(201);
		const { merged, card } = await reply.json();
		expect([merged, card.card_id, card.count], 'the owner, x4').toEqual([true, owner.card_id, 4]);
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[owner.card_id, 4]]);
	});
}
