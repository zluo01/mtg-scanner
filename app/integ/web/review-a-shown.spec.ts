import type { Page } from '@playwright/test';
import type { IdentifyResponse } from '../../shared/api.ts';
import { addCard, importCards, photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen once a photo's review is shown (a card sent or
// stored). The page's clock is taken after the scanner opens and before the photo is chosen, and run out
// (runClockOut, README.md, "Where the expectation is that something does not happen") once the review is
// shown, before the look. What the photo sets going: it is worked on in the page (Scanner.process:
// decoded, the cards found and straightened, the identify sent; the detector's own runtime included, under
// the clock as it is) and the review is shown (ScanReview.tsx); no timer of the app's own, no animation but
// the spinner, which only turns (its end is Infinity); no shadow root or frame; the app stores only through
// Add's request, which `adds` records. None of it is on the README's list of what a turn does not wait for.

/**
 * The scanner opened by "Scan a card" and a photo chosen, as a person's picker would, with the page's clock
 * taken in between; the review once shown, with the identify answer the page received and every card the
 * page sends to be added.
 */
async function scan(page: Page, file: string) {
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
	return { scanner, result, adds };
}

/** A set code and collector number as one line of text, in any case. */
const label = (p: { set_code: string; collector_number: string }) =>
	new RegExp(`^${p.set_code} ${p.collector_number}$`, 'i');

// Choosing a photo exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.confident.shown at ${vp}: a confident match shows "Match found": the photo beside the matched printing with its similarity, name, set and number, artist, the foil switch, Discard, Wrong card and Add; nothing is stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id, { foil: true }); // owned in foil only
		const stored = snapshot(server);
		const page = await open(server, vp);

		const { scanner, result, adds } = await scan(page, 'single-m11-146.jpg');
		await runClockOut(page);

		expect([result.confidence, result.candidates[0]?.scryfall_id], 'the real answer').toEqual([
			'CONFIDENT',
			titan.scryfall_id,
		]);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
		await expect(scanner.locator('img[src^="blob:"]'), 'the photo').toBeVisible();
		await expect(scanner.locator(`img[src*="${titan.scryfall_id}"]`), 'the matched printing').toBeVisible();
		await expect(
			scanner.getByText(`${Math.round(result.similarity * 100)}%`),
			'its similarity',
		).toBeVisible();
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(titan.name);
		await expect(scanner.getByText(label(titan))).toBeVisible();
		await expect(scanner.getByText(titan.artist!, { exact: true })).toBeVisible();
		await expect(scanner.locator('button[aria-pressed]'), 'the foil switch').toBeEnabled();
		for (const name of ['Discard', 'Wrong card', 'Add']) {
			await expect(scanner.getByRole('button', { name, exact: true })).toBeEnabled();
		}
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.confident.neo at ${vp}: a photo of a two-faced card gets the confident review of Azusa's Many Journeys NEO 172; nothing is stored`, async ({
		server,
		open,
	}) => {
		// Its set, number and printing id; the index holds a row per face, so the name is the route's own.
		const azusa = await printing('neo', '172');
		const page = await open(server, vp);

		const { scanner, result, adds } = await scan(page, 'single-neo-172.jpg');
		await runClockOut(page);

		expect(result.confidence, 'the real answer').toBe('CONFIDENT');
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText("Azusa's Many Journeys");
		await expect(scanner.getByText(label(azusa))).toBeVisible();
		await expect(scanner.locator(`img[src*="${azusa.scryfall_id}"]`), 'its printing').toBeVisible();
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.ambiguous.shown at ${vp}: an answer of AMBIGUOUS shows "Best guess": the photo beside the best match, ready to add or correct; nothing is stored`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
		const stored = snapshot(server);
		const page = await open(server, vp);
		// The real answer, with only its confidence and similarity changed.
		await page.route('**/api/identify', async (route) => {
			const response = await route.fetch();
			const real = (await response.json()) as IdentifyResponse;
			await route.fulfill({ response, json: { ...real, confidence: 'AMBIGUOUS', similarity: 0.55 } });
		});

		const { scanner, result, adds } = await scan(page, 'single-zen-21.jpg');
		await runClockOut(page);

		expect(result.candidates[0]?.scryfall_id, 'the best match').toBe(kor.scryfall_id);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Best guess');
		await expect(scanner.locator('img[src^="blob:"]'), 'the photo').toBeVisible();
		await expect(scanner.locator(`img[src*="${kor.scryfall_id}"]`), 'beside the best match').toBeVisible();
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(kor.name);
		await expect(scanner.getByText(label(kor))).toBeVisible();
		for (const name of ['Add', 'Wrong card']) {
			await expect(
				scanner.getByRole('button', { name, exact: true }),
				'ready to add or correct',
			).toBeEnabled();
		}
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
