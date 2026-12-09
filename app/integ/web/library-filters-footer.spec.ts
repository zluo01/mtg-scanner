import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** The names on the grid's tiles, sorted; the grid is read behind the open sheet. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

/** The address's parameters. */
const address = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** The footer's primary button, on the right of the action bar (Phase 5, Visual design). */
const primary = (sheet: Locator) => sheet.locator('.sheet-panel > div').last().getByRole('button').last();

/**
 * Of these, the search "o" alone finds Tormented Angel and Kor Outfitter by their names: no other name
 * has an "o", nor do the set names Urza's Destiny, Zendikar and Unhinged, and no set code starts with one.
 */
const RESET_LIBRARY = `Count,Name,Edition,Collector Number
1,Tormented Angel,uds,22
1,Bubbling Beebles,uds,29
1,Kor Outfitter,zen,21
1,Little Girl,unh,16
`;

/** Two Urza's Destiny cards, three of Mercadian Masques (from the index, with their artists), one of Masters Edition II. */
const SHOW_LIBRARY = `Count,Name,Edition,Collector Number
1,Henge of Ramos,mmq,318
1,Puppet's Verdict,mmq,208
1,Moonlit Wake,mmq,29
1,Tormented Angel,uds,22
1,Bubbling Beebles,uds,29
1,Wings of Aesthir,me2,199
`;

/** Three bonus cards of Vintage Masters, one of them (Time Walk) with no "o"; two other cards, one with an "o". */
const LIVE_LIBRARY = `Count,Name,Edition,Collector Number
1,Black Lotus,vma,4
1,Mox Jet,vma,6
1,Time Walk,vma,2
1,Kor Outfitter,zen,21
1,Bubbling Beebles,uds,29
`;

// The footer's buttons and the chips are pressed in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.reset at ${vp}: Reset removes the filters and keeps the search and the sort; the sheet stays open and Reset is disabled`, async ({
		server,
		open,
	}) => {
		await importCards(server, RESET_LIBRARY);
		const page = await open(server, vp, { path: '/?q=o&sort=mana&set=uds' });
		const sheet = await openFilters(page);
		const reset = sheet.getByRole('button', { name: 'Reset' });
		await press(reset);
		await expect.poll(() => address(page)).toEqual({ q: 'o', sort: 'mana' });
		await expect(page.locator('header .h-12 > span'), 'what the search alone shows').toHaveText('2 of 4');
		await expect(sheet).toBeVisible();
		await expect(reset).toBeDisabled();
	});

	test(`2b.library.filters.reset-disabled at ${vp}: with no filter, Reset is disabled and the footer reads "Show N cards"`, async ({
		server,
		open,
	}) => {
		await importCards(server, RESET_LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await expect(sheet.getByRole('button', { name: 'Reset' })).toBeDisabled();
		await expect(primary(sheet)).toHaveText('Show 4 cards');
	});

	test(`2b.library.filters.show-n at ${vp}: "Show N cards" only closes the sheet; the filters were already applied`, async ({
		server,
		open,
	}) => {
		await importCards(server, SHOW_LIBRARY);
		const state = new URLSearchParams({
			set: 'mmq,uds',
			artist: 'Edward P. Beard%2C Jr.,Greg Hildebrandt & Tim Hildebrandt',
		});
		const page = await open(server, vp, { path: `/?${state}` });
		await expect
			.poll(() => shown(page), 'the filtered view')
			.toEqual(['Henge of Ramos', 'Moonlit Wake', "Puppet's Verdict", 'Tormented Angel']);
		const before = { address: address(page), grid: await shown(page) };
		const sheet = await openFilters(page);
		await press(primary(sheet));
		await expect(sheet).toBeHidden();
		expect({ address: address(page), grid: await shown(page) }, 'the same view').toEqual(before);
	});

	test(`2b.library.filters.live at ${vp}: a filter changed with the sheet open updates the grid behind it, and the footer counts it with the search`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIVE_LIBRARY);
		const page = await open(server, vp, { path: '/?q=o&sort=mana' });
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'Bonus', exact: true }));
		await expect.poll(() => shown(page), 'bonus cards with an "o"').toEqual(['Black Lotus', 'Mox Jet']);
		await expect(primary(sheet)).toHaveText('Show 2 cards');
		await expect(sheet, 'all of it with the sheet open').toBeVisible();
	});
}
