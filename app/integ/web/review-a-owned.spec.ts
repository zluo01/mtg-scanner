import type { Page } from '@playwright/test';
import type { IdentifyResponse } from '../../shared/api.ts';
import { addCard, importCards, photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen (something sent or stored). The page's clock is
// taken after the scanner opens and before the photo is chosen, and run out (runClockOut, README.md,
// "Where the expectation is that something does not happen") after the route's action, before the look.
// What the photo and the foil switch set going: the photo is worked on in the page and the review shown
// (Scanner.process, ScanReview.tsx); the switch changes the draft, and with it the owned line, at once; no
// timer of the app's own, no animation but the spinner, which only turns (its end is Infinity); no shadow
// root or frame; the app stores only through Add's request. None of it is on the README's list of what a
// turn does not wait for.

/**
 * The scanner opened by "Scan a card" and a photo chosen, with the page's clock taken in between; the review
 * once shown. From then on every request the page sends to /api/ is noted: the review works on a draft, so
 * the switch sends nothing.
 */
async function scan(page: Page, file: string) {
	// Every card the page sends to be added, from before the photo.
	const adds: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/cards') adds.push(r.url());
	});
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await page.clock.install();
	await scanner.locator('input[type=file]').setInputFiles(photo(file));
	await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.startsWith('/api/')) sent.push(`${r.method()} ${r.url()}`);
	});
	return {
		scanner,
		sent,
		adds,
		/** The review's foil switch, the one control of its main view that is pressed or not. */
		foil: scanner.locator('button[aria-pressed]'),
		/** The line saying the card is already owned, with its count. */
		owned: scanner.getByText(/already have this/),
	};
}

// Choosing a photo and the review's foil switch exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.confident.owned at ${vp}: a scan of a card already owned not foil ×1 says so with its count before Add, and that adding makes it ×2; nothing is stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id);
		const stored = snapshot(server);
		const page = await open(server, vp);

		const { scanner, owned, adds } = await scan(page, 'single-m11-146.jpg');

		await runClockOut(page);
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(titan.name);
		await expect(owned, 'owned ×1, adding makes ×2').toHaveText(/×1\D+×2\D*$/);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.confident.foil at ${vp}: with the foil printing owned ×1, the review's foil switch on says it is owned, off again the line goes; only the draft changes, nothing is sent or stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id, { foil: true });
		const stored = snapshot(server);
		const page = await open(server, vp);
		const { scanner, sent, foil, owned } = await scan(page, 'single-m11-146.jpg');
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
		await expect(foil).toHaveAttribute('aria-pressed', 'false');
		await expect(owned, 'not owned in this printing not foil').toHaveCount(0);

		await press(foil);
		await expect(foil).toHaveAttribute('aria-pressed', 'true');
		await expect(owned, 'the foil card owned ×1').toHaveText(/×1\D+×2\D*$/);
		await press(foil);
		await expect(foil).toHaveAttribute('aria-pressed', 'false');
		await expect(owned, 'gone with the switch').toHaveCount(0);

		await runClockOut(page);
		expect(sent, 'nothing sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.ambiguous.foil at ${vp}: in a "Best guess" of a card owned ×3 not foil, the foil switch on takes the owned line away, since the foil printing is not owned; only the draft changes, nothing is sent or stored`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
		const stored = snapshot(server);
		const page = await open(server, vp);
		// The real answer, with only its confidence and similarity changed.
		await page.route('**/api/identify', async (route) => {
			const response = await route.fetch();
			const real = (await response.json()) as IdentifyResponse;
			await route.fulfill({ response, json: { ...real, confidence: 'AMBIGUOUS', similarity: 0.55 } });
		});
		const { scanner, sent, foil, owned } = await scan(page, 'single-zen-21.jpg');
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Best guess');
		await expect(owned, 'owned ×3').toHaveText(/×3\D+×4\D*$/);

		await press(foil);

		await runClockOut(page);
		await expect(foil).toHaveAttribute('aria-pressed', 'true');
		await expect(owned, 'the foil printing is not owned').toHaveCount(0);
		expect(sent, 'nothing sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
