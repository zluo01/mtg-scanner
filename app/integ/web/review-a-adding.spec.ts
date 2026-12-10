import fs from 'node:fs';
import path from 'node:path';
import { photo, photos, printing, rows } from '../harness/server.ts';
import { ALL_VIEWPORTS, assertGridMatchesLibrary, expect, press, test, VIEWPORTS } from '../harness/web.ts';

// Add and closing exist at every viewport: Escape where a keyboard does, the sheet's Close at a touch screen.
for (const vp of ALL_VIEWPORTS) {
	const how = VIEWPORTS[vp].hasTouch ? 'Close' : 'Escape';
	test(`2b.cards.review.adding.close at ${vp}: ${how} while the review reads "Adding" closes the scanner at once, and the add still completes: 201, the new card stored with its photo, the grid as /api/library, a notice naming it; opened again, the scanner is at its pick step`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(kor.name);
		// The card's request held until the test lets it go, as on a slow network.
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(
			(url) => url.pathname === '/api/cards',
			async (route) => {
				await held;
				await route.continue();
			},
		);
		const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		await expect(scanner.getByRole('button', { name: 'Adding' })).toBeDisabled();

		if (how === 'Close') await press(scanner.getByRole('button', { name: 'Close' }));
		else await page.keyboard.press('Escape');

		await expect(scanner, 'closed at once, before the answer').toBeHidden();
		// No sheet is open now, so the notice is the page's own, in its popover.
		// biome-ignore lint/correctness/noPlaywrightMissingAwait: watched from before the release, awaited below; awaited here it would wait for an add that is held
		const notice = expect(page.locator('[popover]').getByRole('button', { name: kor.name })).toBeVisible();
		release();
		const reply = await answered;
		expect(reply.status()).toBe(201);
		const id = new URL(reply.url()).searchParams.get('card_id')!;
		expect(
			rows(server).map((r) => [r.card_id, r.scryfall_id, r.foil, r.count]),
			'the new card',
		).toEqual([[id, kor.scryfall_id, 0, 1]]);
		expect(photos(server), 'its photo').toEqual([`${id}.jpg`]);
		const sent = reply.request().postDataBuffer();
		// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
		expect(sent && fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(sent)).toBe(true);
		await notice;
		await assertGridMatchesLibrary(page, server);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		await expect(scanner.getByRole('heading', { level: 2 }), 'opened again: the pick step').toHaveText(
			'Scan',
		);
		await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'no review').toHaveCount(0);
	});
}
