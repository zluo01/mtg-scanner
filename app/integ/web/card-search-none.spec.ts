import type { Locator, Page } from '@playwright/test';
import { importCards, photo, printing, type Server } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	type Fixtures,
	press,
	runClockOut,
	test,
	type Viewport,
} from '../harness/web.ts';

// `none-typed-on` looks for something that must not happen after a key ("No printings found" said while the
// text is typed or searched, for the last search or for the new text). It takes the page's clock before the
// key and runs it out (runClockOut, README.md, "Where the expectation is that something does not happen")
// before it looks. What a key sets going: the field's input handler (CardSearch.tsx), and the search for
// the text 300 ms later on the page's timer, which the turns run; that request is held by the test until
// after the look on purpose (the look is at what the sheet says while it waits); no animation but the
// spinner, which only turns (its end is Infinity). None of the rest is on the README's list of what a turn
// does not wait for.

/**
 * Phase 6, open decision 20: the card search says "No printings found" only once a search for the text in
 * the field has come back empty. The browser test is the judge's B5 (review-judge-web.md): part 1 in a card's
 * detail and once in the scan review's "Find the card", part 2 in a card's detail.
 */

/** Kor Outfitter in the library, its detail open, "Wrong card?" pressed and the search for its name answered. */
async function detailSearch(server: Server, open: Fixtures['open'], vp: Viewport) {
	const kor = await printing('zen', '21');
	await importCards(server, `Count,Name,Edition,Collector Number\n1,${kor.name},zen,21\n`);
	const page = await open(server, vp);
	await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));
	const sheet = page.getByRole('dialog', { name: 'Card details' });
	await press(sheet.getByRole('button', { name: 'Wrong card?' }));
	await expect(sheet.getByRole('listitem').first()).toBeVisible();
	return { page, sheet, field: sheet.getByRole('searchbox') };
}

/** Every GET /api/search from now on is held until `release()`; `held` lists the text of each one held. */
async function holdSearches(page: Page) {
	const held: string[] = [];
	let release!: () => void;
	const released = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(
		(url) => url.pathname === '/api/search',
		async (route) => {
			held.push(new URL(route.request().url()).searchParams.get('q') ?? '');
			await released;
			// A search the page has given up meanwhile goes nowhere.
			await route.continue();
		},
	);
	return { held, release };
}

/**
 * From now on, every moment `sheet` says "No printings found", noted in the page by a mutation observer, so
 * that none is missed however briefly it shows; `seen()` reads what it noted.
 */
async function watch(sheet: Locator) {
	await sheet.evaluate((dialog) => {
		const noted: string[] = [];
		const look = () => {
			const text = dialog.textContent ?? '';
			const at = text.indexOf('No printings found');
			if (at >= 0) noted.push(text.slice(at, at + 60));
		};
		look();
		new MutationObserver(look).observe(dialog, { subtree: true, childList: true, characterData: true });
		Object.assign(window, { noted });
	});
	return () => sheet.page().evaluate(() => (window as unknown as { noted: string[] }).noted);
}

/**
 * Part 1, in an open card search with an empty field: "zzqxj" typed 60 ms a key with every search held. Up to the
 * moment the held answer is let go nothing says "No printings found"; after it, the sheet does.
 */
async function part1(page: Page, sheet: Locator, field: Locator) {
	const { held, release } = await holdSearches(page);
	const seen = await watch(sheet);

	await field.pressSequentially('zzqxj', { delay: 60 });

	await expect.poll(() => held, 'the search for the whole text, held').toContain('zzqxj');
	expect(await seen(), 'before the answer').toEqual([]);
	release();
	await expect(sheet.getByText(/No printings found for “zzqxj”/)).toBeVisible();
}

// Typing into the card search, and the buttons that open it, exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.search.none at ${vp}: "zzqxj" typed into the cleared field: "No printings found" is not shown before the held search has answered, and "No printings found for “zzqxj”" is once it has`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field } = await detailSearch(server, open, vp);
		await field.fill('');

		await part1(page, sheet, field);
	});

	test(`2b.cards.search.none-typed-on at ${vp}: after "zzqxj" has come back empty, a "k" typed on: from the key until its held search has answered nothing says "No printings found", and "No printings found for “zzqxjk”" does once it has`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field } = await detailSearch(server, open, vp);
		await field.fill('');
		await field.fill('zzqxj');
		await expect(
			sheet.getByText(/No printings found for “zzqxj”/),
			'the empty answer for "zzqxj"',
		).toBeVisible();
		const { held, release } = await holdSearches(page);
		const seen = await watch(sheet);
		await page.clock.install();

		await field.press('k');

		// What the sheet says in words, read at once: nothing of "No printings found", for any text.
		const saysNone = () => sheet.evaluate((d) => (d.textContent ?? '').includes('No printings found'));
		expect(await saysNone(), 'right after the key: no "No printings found"').toBe(false);
		// The search for "zzqxjk" is made 300 ms after the key, on the page's clock; it is held.
		await runClockOut(page);
		await expect.poll(() => held, 'the search for "zzqxjk", held').toContain('zzqxjk');
		expect(await saysNone(), 'while "zzqxjk" is searched: no "No printings found"').toBe(false);
		expect(
			(await seen()).filter((said) => said.includes('zzqxjk')),
			'nothing said of "zzqxjk" before its search answered',
		).toEqual([]);
		release();
		await expect(sheet.getByText(/No printings found for “zzqxjk”/)).toBeVisible();
	});

	test(`2b.cards.search.retype at ${vp}: "kor" searched, cut to "k" and typed back to "kor": "No printings found" is not shown at any moment, before or after the held search answers, and its printings are listed`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field } = await detailSearch(server, open, vp);
		await field.fill('');
		const first = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'kor');
		await field.fill('kor');
		const printings = (await (await first).json()).cards as unknown[];
		await expect(sheet.getByRole('listitem'), 'the printings of "kor"').toHaveCount(printings.length);
		const { held, release } = await holdSearches(page);
		const seen = await watch(sheet);

		await field.press('Backspace');
		await field.press('Backspace');
		await expect(field).toHaveValue('k');
		await field.pressSequentially('or', { delay: 60 });

		await expect.poll(() => held, 'the search for "kor", held').toContain('kor');
		expect(await seen(), 'before the answer').toEqual([]);
		const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'kor');
		release();
		const cards = (await (await answered).json()).cards as unknown[];
		expect(cards.length, 'the answer lists printings').toBeGreaterThan(0);
		await expect(sheet.getByRole('listitem')).toHaveCount(cards.length);
		expect(await seen(), 'nor after it').toEqual([]);
	});

	test(`2b.cards.search.review.none at ${vp}: in the scan review's "Find the card", "zzqxj" typed: "No printings found" is not shown before the held search has answered, and "No printings found for “zzqxj”" is once it has`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		// A scan the index does not recognise: the server's real answer for the photo, with only its confidence
		// set to NO_MATCH on the way to the page, as review-b-nomatch.spec.ts does.
		await page.route('**/api/identify', async (route) => {
			const real = await route.fetch();
			await route.fulfill({
				response: real,
				json: { ...(await real.json()), confidence: 'NO_MATCH', similarity: 0.3 },
			});
		});
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Not recognised');
		await press(scanner.getByRole('button', { name: 'Search', exact: true }));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Find the card');
		const field = scanner.getByRole('searchbox');
		await expect(field, 'the field starts empty').toHaveValue('');

		await part1(page, scanner, field);
	});
}
