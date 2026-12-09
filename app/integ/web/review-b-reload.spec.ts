import type { Locator, Page } from '@playwright/test';
import { photo, printing, type Server, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, runClockOut, test } from '../harness/web.ts';

// Both tests look for something that must not happen after a reload (something stored or sent to be stored,
// a sheet open). Each takes the page's clock before the reload, which keeps it, and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") once the library has
// loaded again, before it looks. What the reload sets going: the app starts again and loads the library,
// whose answer has come before the look (ready: no spinner); no timer of the app's own, no animation but
// the spinner, which only turns (its end is Infinity); no shadow root or frame; the app stores only through
// requests, which `writes` records. None of it is on the README's list of what a turn does not wait for.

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

/** A reload, with the page's clock installed before it; once what it set going has run out, no sheet is open. */
async function reload(page: Page) {
	await page.clock.install();
	await page.reload();
	await ready(page);
	await runClockOut(page);
	await expect(page.locator('dialog[open]'), 'no sheet open').toHaveCount(0);
}

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.candidates.reload at ${vp}: a reload on "Pick the printing" drops the sheet and the review with it; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { stored, sent } = await pickThePrinting(page, server);

		await reload(page);

		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.search.reload at ${vp}: a reload on "Find the card", the focus in its field holding the name, drops the sheet and the review with it; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await pickThePrinting(page, server);
		await press(scanner.getByRole('button', { name: 'Search instead' }));
		const field = scanner.getByRole('searchbox');
		await expect(field).toBeFocused();
		await expect(field).toHaveValue((await printing('zen', '21')).name);

		await reload(page);

		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
