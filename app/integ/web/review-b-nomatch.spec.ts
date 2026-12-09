import type { Locator, Page } from '@playwright/test';
import type { IdentifyResponse } from '../../shared/api.ts';
import { photo, type Server, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen (something stored or sent to be stored). Each
// takes the page's clock before the route's action (for `nomatch.shown`, the photo itself, after the
// scanner opened) and runs it out (runClockOut, README.md, "Where the expectation is that something does
// not happen") before it looks. What the action sets going: the photo is worked on in the page
// (Scanner.process: decoded, the cards found and straightened, the identify sent) and the review shown;
// the review's buttons change its view or its draft at once (ScanReview.tsx), the card search asks the
// server at once for the draft's name, Discard goes back to the pick step; no timer of the app's own, no
// animation but the spinner, which only turns (its end is Infinity); no shadow root or frame; the app
// stores only through Add's request, which `writes` records. None of it is on the README's list of what a
// turn does not wait for.

/**
 * The real model recognises the test photos, so a scan that matches nothing is the server's real answer for
 * single-m11-146.jpg with only its confidence set to NO_MATCH and its similarity to 0.3 on the way to the page
 * (Phase 6, Validation: "the page relabelled the server's real answer; the sheet itself is the app's own").
 */
async function relabelled(page: Page) {
	await page.route('**/api/identify', async (route) => {
		const real = await route.fetch();
		await route.fulfill({
			response: real,
			json: { ...(await real.json()), confidence: 'NO_MATCH', similarity: 0.3 },
		});
	});
	await press(page.getByRole('button', { name: 'Scan a card' }));
	return page.getByRole('dialog', { name: 'Scan cards' });
}

/**
 * The scanner at "Not recognised", and the answer as the page got it; with what was stored and every request
 * sent to be stored from before the photo was chosen.
 */
async function notRecognised(page: Page, server: Server) {
	const scanner: Locator = await relabelled(page);
	const stored = snapshot(server);
	const sent = writes(page);
	const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/identify');
	await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
	const answer: IdentifyResponse = await (await answered).json();
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Not recognised');
	return { scanner, answer, stored, sent };
}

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

/** A printing's label, as the review shows it. */
const label = (p: { set_code: string; collector_number: string }) =>
	`${p.set_code.toUpperCase()} ${p.collector_number}`;

/** The scanner's pick step, with no photo kept. */
async function expectPickStep(scanner: Locator) {
	await expect(scanner.getByRole('heading', { level: 2 }), 'the pick step').toHaveText('Scan');
	await expect(scanner.getByRole('button', { name: 'Choose a photo' })).toBeVisible();
	await expect(scanner.getByRole('img', { name: 'Selected for scanning' }), 'no photo kept').toHaveCount(0);
}

// Choosing a photo, the review's buttons and a guess's tile exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.nomatch.shown at ${vp}: a photo the index does not recognise shows "Not recognised" with Search and Discard, the closest guesses behind a link, and nothing to add a card with; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const scanner = await relabelled(page);
		const stored = snapshot(server);
		const sent = writes(page);
		await page.clock.install();

		await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));

		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Not recognised');
		// Every button of the sheet, by its name: an icon's label or its text.
		const buttons = await scanner
			.getByRole('button')
			.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim()).sort());
		expect(buttons, 'Search and Discard only (decision 21 keeps the guesses link)').toEqual([
			'Close',
			'Discard',
			'Search',
			'Show the closest guesses',
		]);
		await runClockOut(page);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.nomatch.candidates at ${vp}: Show the closest guesses offers every candidate of the answer; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, answer, stored, sent } = await notRecognised(page, server);
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Show the closest guesses' }));

		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
		const tiles = scanner.locator('.grid > button');
		await expect(tiles, 'one tile per candidate').toHaveCount(answer.candidates.length);
		for (const c of answer.candidates) {
			await expect(tiles.filter({ hasText: c.name }).filter({ hasText: label(c) }), label(c)).toHaveCount(1);
		}
		await runClockOut(page);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.nomatch.search at ${vp}: Search on "Not recognised" opens the card search, and Back leads to "Not recognised" again; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await notRecognised(page, server);
		const title = scanner.getByRole('heading', { level: 2 });
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Search', exact: true }));
		await expect(title, 'the card search').toHaveText('Find the card');
		await expect(scanner.getByRole('searchbox')).toBeVisible();

		await press(scanner.getByRole('button', { name: 'Back' }));
		await expect(title).toHaveText('Not recognised');
		await runClockOut(page);
		await expect(title, 'still "Not recognised"').toHaveText('Not recognised');
		await expect(
			scanner.getByRole('button', { name: 'Add', exact: true }),
			'still nothing to add',
		).toHaveCount(0);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.nomatch.discard at ${vp}: Discard on "Not recognised" goes back to the pick step and stores nothing`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await notRecognised(page, server);
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Discard' }));

		await expectPickStep(scanner);
		await runClockOut(page);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.nomatch.candidates.pick at ${vp}: the first of the closest guesses, picked, becomes the printing ("Card chosen", Add offered); Discard then goes back to the pick step and stores nothing`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, answer, stored, sent } = await notRecognised(page, server);
		const first = answer.candidates[0]!;
		await press(scanner.getByRole('button', { name: 'Show the closest guesses' }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
		await page.clock.install();

		await press(scanner.locator('.grid > button').filter({ hasText: label(first) }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Card chosen');
		await expect(scanner.getByRole('heading', { level: 3 }), 'the pick').toHaveText(first.name);
		await expect(scanner.getByText(label(first), { exact: true })).toBeVisible();
		await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'Add offered').toBeEnabled();

		await press(scanner.getByRole('button', { name: 'Discard' }));
		await expectPickStep(scanner);
		await runClockOut(page);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
