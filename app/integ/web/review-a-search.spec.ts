import type { Locator, Page } from '@playwright/test';
import type { IdentifyResponse } from '../../shared/api.ts';
import { photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen (something sent or stored). The page's clock is
// taken after the scanner opens and before the photo is chosen, and run out (runClockOut, README.md,
// "Where the expectation is that something does not happen") after the route's action, before the look.
// What the photo and the review's buttons set going: the photo is worked on in the page and the review
// shown (Scanner.process, ScanReview.tsx); Search instead opens the card search, which asks the server at
// once for the draft's name; text typed into it is searched 300 ms after the last key, on the page's timer,
// which the turns run (search.pick runs them out after typing); a pick and Back change the review at once;
// no other timer, no animation but the spinners, which only turn (their end is Infinity); no shadow root or
// frame; the app stores only through Add's request. None of it is on the README's list of what a turn does
// not wait for.

/**
 * The scanner opened by "Scan a card" and Inferno Titan's photo chosen, with the page's clock taken in
 * between; once the review is shown, the printings it offers besides the one shown.
 */
async function scan(page: Page) {
	// Every card the page sends to be added, from before the photo.
	const adds: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/cards') adds.push(r.url());
	});
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await page.clock.install();
	const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/identify');
	await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
	const result = (await (await answered).json()) as IdentifyResponse;
	await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
	const shown = result.candidates[0]!.scryfall_id;
	return { scanner, adds, others: result.candidates.filter((c) => c.scryfall_id !== shown) };
}

/** From the review's main view: Wrong card, "Pick the printing", then Search instead. */
async function toSearch(scanner: Locator) {
	await press(scanner.getByRole('button', { name: 'Wrong card', exact: true }));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
	await press(scanner.getByRole('button', { name: 'Search instead' }));
}

/** A set code and collector number at the start of a line of text, in any case. */
const label = (c: { set_code: string; collector_number: string }) =>
	new RegExp(`^${c.set_code} ${c.collector_number}`, 'i');

// The review's buttons and its card search exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.search.open at ${vp}: Search instead in "Pick the printing" opens the card search, "Find the card"; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, adds } = await scan(page);

		await toSearch(scanner);

		await runClockOut(page);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Find the card');
		await expect(scanner.getByRole('searchbox')).toBeVisible();
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.search.back at ${vp}: Back in "Find the card" returns to the review's main view, "Card chosen" with the printing picked before, not to "Pick the printing"; nothing is sent or stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, others } = await scan(page);
		// A printing picked among the candidates first: the review reads "Card chosen".
		const picked = others[0]!;
		await press(scanner.getByRole('button', { name: 'Wrong card', exact: true }));
		await press(scanner.getByRole('button').filter({ has: page.getByText(label(picked)) }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Card chosen');
		await toSearch(scanner);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Find the card');
		// The search the field starts with has come back; from now on nothing more is to be sent.
		await expect(scanner.getByRole('listitem').first()).toBeVisible();
		const sent: string[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).pathname.startsWith('/api/')) sent.push(`${r.method()} ${r.url()}`);
		});

		await press(scanner.getByRole('button', { name: 'Back', exact: true }));

		await runClockOut(page);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Card chosen');
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(picked.name);
		await expect(scanner.getByText(label(picked)), 'the printing picked before').toBeVisible();
		await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeEnabled();
		expect(sent, 'nothing sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.search.pick at ${vp}: in "Find the card", "10e 317★" typed and its printing picked (a number with a star) becomes the draft, back in the review's main view; nothing is stored`, async ({
		server,
		open,
	}) => {
		// Colossus of Sardia, 10e 317★: a collector number with a star.
		const star = await printing('10e', '317★');
		const page = await open(server, vp);
		const { scanner, adds } = await scan(page);
		await toSearch(scanner);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Find the card');

		await scanner.getByRole('searchbox').fill('10e 317★');
		// The search is made 300 ms after the last key, on the page's clock.
		await runClockOut(page);
		await press(
			scanner
				.getByRole('listitem')
				.filter({ has: page.getByText(label(star)) })
				.getByRole('button'),
		);

		await runClockOut(page);
		await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'the main view').toBeEnabled();
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(star.name);
		await expect(
			scanner.getByText(new RegExp(`^${star.set_code} ${star.collector_number}$`, 'i')),
		).toBeVisible();
		await expect(scanner.getByText(star.artist!, { exact: true })).toBeVisible();
		expect(adds, 'no card sent').toEqual([]);
		await expect(scanner.locator(`img[src*="${star.scryfall_id}"]`), 'its printing').toBeVisible();
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});
}
