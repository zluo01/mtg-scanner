import type { Page } from '@playwright/test';
import type { IdentifyResponse } from '../../shared/api.ts';
import { printing, type Server, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, scanToReview, test } from '../harness/web.ts';

// Every test here looks for something that must not happen (something stored or sent to be stored). Each
// takes the page's clock before the route's action and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks. What the action sets going: the review
// changes its view or the scan's choice at once (ScanReview.tsx), and Discard takes the scan out of the
// list (Scanner.tsx); the card search opened by Search instead asks the server at once for the draft's
// name; no timer of the review's own, no animation but the spinner, which only turns (its end is Infinity);
// no shadow root or frame; it stores only through Add's request, which `writes` records. None of it is on
// the README's list of what a turn does not wait for.

/**
 * A scan of Kor Outfitter (zen 21) that comes back not certain: the server's real answer, with only its
 * confidence set to AMBIGUOUS and its similarity to 0.55 on the way to the page, as the route's state says
 * (the real model is sure of a clean photo). Returns the scanner at "Best guess" and the answer the page got,
 * with what was stored and every request sent to be stored from before the photo was chosen.
 */
async function bestGuess(page: Page, server: Server) {
	await page.route('**/api/identify', async (route) => {
		const real = await route.fetch();
		await route.fulfill({
			response: real,
			json: { ...(await real.json()), confidence: 'AMBIGUOUS', similarity: 0.55 },
		});
	});
	const stored = snapshot(server);
	const sent = writes(page);
	const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/identify');
	const scanner = await scanToReview(page, 'single-zen-21.jpg');
	const answer: IdentifyResponse = await (await answered).json();
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Best guess');
	return { scanner, answer, stored, sent };
}

/**
 * Every request the page sends from now on that could store something: any but a GET, the find and the
 * identify (neither stores anything).
 */
function writes(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		const { pathname } = new URL(r.url());
		if (
			pathname.startsWith('/api/') &&
			r.method() !== 'GET' &&
			!['/api/find', '/api/identify'].includes(pathname)
		)
			sent.push(`${r.method()} ${pathname}`);
	});
	return sent;
}

/** A printing's label, as the review shows it under the name. */
const label = (p: { set_code: string; collector_number: string }) =>
	`${p.set_code.toUpperCase()} ${p.collector_number}`;

// Wrong card, Search instead, Back, Discard and a candidate's tile exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.ambiguous.search at ${vp}: from the best guess's "Pick the printing", Search instead opens the card search, and Back leads to the best guess as it was, still not certain; nothing stored`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const page = await open(server, vp);
		const { scanner, stored, sent } = await bestGuess(page, server);
		const title = scanner.getByRole('heading', { level: 2 });
		await press(scanner.getByRole('button', { name: 'Wrong card' }));
		await expect(title).toHaveText('Pick the printing');
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Search instead' }));
		await expect(title, 'the card search').toHaveText('Find the card');
		await expect(scanner.getByRole('searchbox')).toBeVisible();
		// Its answer drawn first: from 640 px the sheet grows with the list and moves Back down, and a tap's
		// click goes where the finger lifts, so an answer landing inside the tap would pick a printing.
		await expect(scanner.getByRole('listitem').first(), "the search's answer").toBeVisible();

		// Exact: the header's button is "Back to the list".
		await press(scanner.getByRole('button', { name: 'Back', exact: true }));
		await expect(title, 'the best guess, still not certain').toHaveText('Best guess');
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(kor.name);
		await expect(scanner.getByText(label(kor), { exact: true }), 'the same printing').toBeVisible();
		await runClockOut(page);
		await expect(title, 'still the best guess').toHaveText('Best guess');
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.ambiguous.discard at ${vp}: Discard on the best guess takes the scan out of the list, the scanner at its first view with no scan left, and stores nothing`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await bestGuess(page, server);
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Discard' }));

		await expect(scanner.getByRole('heading', { level: 2 }), 'the first view').toHaveText('Scan');
		await expect(scanner.getByRole('button', { name: 'Choose photos' })).toBeVisible();
		await expect(scanner.getByRole('button', { name: /^Review/ }), 'no scan left').toHaveCount(0);
		await runClockOut(page);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.ambiguous.pick at ${vp}: picking the first alternative in the best guess's "Pick the printing" makes it the printing of the review, back on its main view with Add; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, answer, stored, sent } = await bestGuess(page, server);
		const guess = answer.candidates[0]!;
		const first = answer.candidates.find((c) => c.scryfall_id !== guess.scryfall_id)!;
		await press(scanner.getByRole('button', { name: 'Wrong card' }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
		await page.clock.install();

		await press(scanner.getByRole('button', { name: label(first) }));

		await expect(scanner.getByRole('heading', { level: 3 }), 'the pick').toHaveText(first.name);
		await expect(scanner.getByText(label(first), { exact: true })).toBeVisible();
		await expect(scanner.getByText(label(guess), { exact: true }), 'in place of the guess').toHaveCount(0);
		await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'the main view').toBeEnabled();
		await runClockOut(page);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
