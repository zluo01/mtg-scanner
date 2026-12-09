import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * From the index: in Mercadian Masques two cards by Edward P. Beard, Jr. and one by Greg Hildebrandt &
 * Tim Hildebrandt; in Urza's Destiny one by the Hildebrandts and one by Jeff Miracola; outside both, one
 * by each of the two; and three more artists, so that the artist list has its find box (past six).
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Henge of Ramos,mmq,318
1,Puppet's Verdict,mmq,208
1,Moonlit Wake,mmq,29
1,Tormented Angel,uds,22
1,Bubbling Beebles,uds,29
1,Wings of Aesthir,me2,199
1,Reclaim,7ed,263
1,Kor Outfitter,zen,21
1,Coral Eel,9ed,S3
1,Thermokarst,ice,268
1,Forest,5ed,446
`;
const BEARD = 'Edward P. Beard, Jr.';
const HILDEBRANDT = 'Greg Hildebrandt & Tim Hildebrandt';

/** The names on the grid's tiles, sorted; the grid is read behind the open sheet. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

/** The chips under the toolbar, by their labels. */
const chips = (page: Page) => page.getByRole('button', { name: /^Remove filter / }).allTextContents();

async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

// Ticking a row of the filter sheet's lists exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.set-tick at ${vp}: ticking a set by its row shows its cards; a second set adds its own (OR)`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.locator('label', { hasText: 'Mercadian Masques' }));
		await expect.poll(() => shown(page)).toEqual(['Henge of Ramos', 'Moonlit Wake', "Puppet's Verdict"]);
		await press(sheet.locator('label', { hasText: "Urza's Destiny" }));
		await expect
			.poll(() => shown(page))
			.toEqual(['Bubbling Beebles', 'Henge of Ramos', 'Moonlit Wake', "Puppet's Verdict", 'Tormented Angel']);
	});

	test(`2b.library.filters.artist-comma at ${vp}: an artist with a comma, found and ticked, is kept whole, and the comma is escaped as %2C in the address`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.locator('label', { hasText: 'Mercadian Masques' }));
		await sheet.getByPlaceholder('Find an artist').fill('beard');
		await press(sheet.locator('label', { hasText: BEARD }));
		await expect
			.poll(() => shown(page), 'his cards in the set')
			.toEqual(['Henge of Ramos', "Puppet's Verdict"]);
		await expect
			.poll(() => new URL(page.url()).searchParams.get('artist'), 'the address')
			.toBe('Edward P. Beard%2C Jr.');
		expect((await chips(page)).sort(), 'one chip naming him').toEqual([BEARD, 'Mercadian Masques']);
	});

	test(`2b.library.filters.artist-ampersand at ${vp}: a second artist, with an ampersand, adds that artist's cards (OR) inside the sets (AND)`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const state = new URLSearchParams({ set: 'mmq,uds', artist: 'Edward P. Beard%2C Jr.' });
		const page = await open(server, vp, { path: `/?${state}` });
		const sheet = await openFilters(page);
		await sheet.getByPlaceholder('Find an artist').fill('hildebrandt');
		await press(sheet.locator('label', { hasText: HILDEBRANDT }));
		await expect
			.poll(() => shown(page))
			.toEqual(['Henge of Ramos', 'Moonlit Wake', "Puppet's Verdict", 'Tormented Angel']);
		await expect
			.poll(() => new URL(page.url()).searchParams.get('artist'), 'the address holds the artist whole')
			.toContain(HILDEBRANDT);
	});
}
