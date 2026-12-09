import type { Locator, Page } from '@playwright/test';
import type { IdentifyResponse, ScanCandidate } from '../../shared/api.ts';
import { importCards, photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen (something sent or stored). The page's clock is
// taken after the scanner opens and before the photo is chosen, and run out (runClockOut, README.md,
// "Where the expectation is that something does not happen") after the route's action, before the look.
// What the photo and the review's buttons set going: the photo is worked on in the page and the review
// shown (Scanner.process, ScanReview.tsx); Wrong card, Back and a candidate's tile change the review's view
// or its draft at once; no timer of the app's own, no animation but the spinner, which only turns (its end
// is Infinity); no shadow root or frame; the app stores only through Add's request. None of it is on the
// README's list of what a turn does not wait for.

/**
 * The scanner opened by "Scan a card" and a photo chosen, with the page's clock taken in between; the review
 * once shown, the identify answer the page received, and the candidates of that answer other than the
 * printing the review shows.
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
	const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/identify');
	await scanner.locator('input[type=file]').setInputFiles(photo(file));
	const result = (await (await answered).json()) as IdentifyResponse;
	await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
	const shown = result.candidates[0]!.scryfall_id;
	return { scanner, adds, others: result.candidates.filter((c) => c.scryfall_id !== shown) };
}

/** Every request the page sends to /api/ from now on. */
function requests(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.startsWith('/api/')) sent.push(`${r.method()} ${r.url()}`);
	});
	return sent;
}

/** A set code and collector number as one line of text, in any case. */
const label = (c: { set_code: string; collector_number: string }) =>
	new RegExp(`^${c.set_code} ${c.collector_number}$`, 'i');

/**
 * "Pick the printing": a tile for each candidate other than the one shown, found by its set and number,
 * with its name. The tiles, by candidate.
 */
async function expectOffered(scanner: Locator, others: ScanCandidate[]) {
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
	// A tile is a button showing a card's image. (An inner locator is looked for inside each button.)
	const page = scanner.page();
	const tiles = scanner.getByRole('button').filter({ has: page.locator('img') });
	await expect(tiles).toHaveCount(others.length);
	const offered = new Map<ScanCandidate, Locator>();
	for (const c of others) {
		const tile = tiles.filter({ has: page.getByText(label(c)) });
		await expect(tile.getByText(c.name, { exact: true })).toBeVisible();
		offered.set(c, tile);
	}
	return offered;
}

// The review's buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.confident.candidates at ${vp}: Wrong card in "Match found" offers first the identify answer's other candidates, "Pick the printing", each with its set, number and similarity, and a way on to the search; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, adds, others } = await scan(page, 'single-m11-146.jpg');
		expect(others.length, 'the answer has other candidates').toBeGreaterThan(0);

		await press(scanner.getByRole('button', { name: 'Wrong card', exact: true }));

		await runClockOut(page);
		for (const [c, tile] of await expectOffered(scanner, others)) {
			await expect(
				tile.getByText(new RegExp(`^${Math.round(c.similarity * 100)}%`)),
				'its similarity',
			).toBeVisible();
		}
		await expect(scanner.getByRole('button', { name: /search/i }), 'a way on to the search').toBeEnabled();
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.ambiguous.candidates at ${vp}: Wrong card in "Best guess" offers the closest matches first, "Pick the printing"; nothing is stored`, async ({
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
		const { scanner, adds, others } = await scan(page, 'single-zen-21.jpg');
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Best guess');

		await press(scanner.getByRole('button', { name: 'Wrong card', exact: true }));

		await runClockOut(page);
		await expectOffered(scanner, others);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.candidates.back at ${vp}: Back in "Pick the printing" returns to "Match found" unchanged, the same printing and the same foil; nothing is sent or stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const { scanner } = await scan(page, 'single-m11-146.jpg');
		// The draft made foil first, so that "the same foil" can be seen.
		const foil = scanner.locator('button[aria-pressed]');
		await press(foil);
		await expect(foil).toHaveAttribute('aria-pressed', 'true');
		await press(scanner.getByRole('button', { name: 'Wrong card', exact: true }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
		const sent = requests(page);

		await press(scanner.getByRole('button', { name: 'Back', exact: true }));

		await runClockOut(page);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(titan.name);
		await expect(scanner.getByText(label(titan))).toBeVisible();
		await expect(foil, 'still foil').toHaveAttribute('aria-pressed', 'true');
		expect(sent, 'nothing sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.candidates.pick at ${vp}: picking the first other candidate makes it the draft and returns to the review's main view, where foil can still be set; nothing is sent or stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, others } = await scan(page, 'single-m11-146.jpg');
		const pick = others[0]!;
		await press(scanner.getByRole('button', { name: 'Wrong card', exact: true }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
		const sent = requests(page);

		await press(scanner.getByRole('button').filter({ has: page.getByText(label(pick)) }));

		for (const name of ['Discard', 'Wrong card', 'Add']) {
			await expect(scanner.getByRole('button', { name, exact: true }), 'the main view').toBeEnabled();
		}
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(pick.name);
		await expect(scanner.getByText(label(pick)), 'the pick, as the draft').toBeVisible();
		await expect(scanner.locator(`img[src*="${pick.scryfall_id}"]`)).toBeVisible();
		const foil = scanner.locator('button[aria-pressed]');
		await press(foil);
		await expect(foil, 'foil set').toHaveAttribute('aria-pressed', 'true');
		await runClockOut(page);
		expect(sent, 'nothing sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});
}
