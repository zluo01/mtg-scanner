import type { Locator, Page } from '@playwright/test';
import { photo, printing, type Server, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, MOUSE_VIEWPORTS, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen after a close (something stored or sent to be
// stored, the sheet open again). Each takes the page's clock before the close and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") before it looks.
// What a close sets going: the scanner abandons the photo and goes back to its pick step (Scanner.tsx
// close), the dialog closes (Dialog.tsx), and a search on its way is aborted (CardSearch.tsx); no timer of
// the app's own, no animation but the spinner, which only turns (its end is Infinity); no shadow root or
// frame; the app stores only through Add's request, which `writes` records. None of it is on the
// README's list of what a turn does not wait for.

/** Every request the page sends from now on that could store something: any but a GET and the identify. */
function writes(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		const { pathname } = new URL(r.url());
		if (pathname.startsWith('/api/') && r.method() !== 'GET' && pathname !== '/api/identify')
			sent.push(`${r.method()} ${pathname}`);
	});
	return sent;
}

/**
 * The scan of Kor Outfitter (zen 21), Wrong card pressed: "Pick the printing"; with what was stored and every
 * request sent to be stored from before the photo was chosen.
 */
async function pickThePrinting(page: Page, server: Server) {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner: Locator = page.getByRole('dialog', { name: 'Scan cards' });
	const stored = snapshot(server);
	const sent = writes(page);
	await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	await press(scanner.getByRole('button', { name: 'Wrong card' }));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
	return { scanner, stored, sent };
}

/** Then Search instead: "Find the card", the focus in its field, which holds the card's name. */
async function findTheCard(page: Page, server: Server) {
	const picking = await pickThePrinting(page, server);
	const { scanner } = picking;
	await press(scanner.getByRole('button', { name: 'Search instead' }));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Find the card');
	const field = scanner.getByRole('searchbox');
	await expect(field).toBeFocused();
	await expect(field).toHaveValue((await printing('zen', '21')).name);
	return picking;
}

/**
 * Closed, the review is abandoned (decision 21: closing abandons anything not yet confirmed): once what the
 * close set going has run out, the sheet is still closed, and the scanner, opened again, is at its pick step
 * with no photo.
 */
async function expectAbandoned(page: Page, scanner: Locator) {
	await expect(scanner, 'the sheet closes').toBeHidden();
	await runClockOut(page);
	await expect(scanner, 'still closed').toBeHidden();
	await press(page.getByRole('button', { name: 'Scan a card' }));
	await expect(scanner.getByRole('heading', { level: 2 }), 'opened again: the pick step').toHaveText('Scan');
	await expect(scanner.getByRole('button', { name: 'Choose a photo' })).toBeVisible();
	await expect(scanner.getByRole('img', { name: 'Selected for scanning' }), 'no photo kept').toHaveCount(0);
}

// The close button exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.candidates.close at ${vp}: Close on "Pick the printing" closes the sheet and abandons the review: opened again, the scanner is at its pick step; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await pickThePrinting(page, server);
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Close' }));

		await expectAbandoned(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.search.close at ${vp}: Close on "Find the card", the focus in its field, closes the sheet and abandons the review: opened again, the scanner is at its pick step; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await findTheCard(page, server);
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Close' }));

		await expectAbandoned(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}

// A key exists where a keyboard does: at a touch viewport a person has no Escape key.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.review.candidates.escape at ${vp}: Escape on "Pick the printing" closes the sheet and abandons the review: opened again, the scanner is at its pick step; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await pickThePrinting(page, server);
		await page.clock.install();

		await page.keyboard.press('Escape');

		await expectAbandoned(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.search.escape at ${vp}: Escape twice on "Find the card", the focus in its field, closes the sheet (which Escape does is not stated) and abandons the review: opened again, the scanner is at its pick step; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await findTheCard(page, server);
		await page.clock.install();

		await page.keyboard.press('Escape');
		await page.keyboard.press('Escape');

		await expectAbandoned(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
