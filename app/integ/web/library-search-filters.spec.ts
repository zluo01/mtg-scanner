import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test, VIEWPORTS } from '../harness/web.ts';

/**
 * From the index: Frost Titan and Inferno Titan are mythic, Titania's Song rare; Mulldrifter (mm2 51) is
 * uncommon, Hulldrifter, a typo away from it, and Kor Outfitter common. Each was added at a moment of
 * its own, Inferno Titan after Frost Titan, so that "Recently added" and "Name" order the Titans apart.
 */
const LIBRARY = `Count,Name,Edition,Collector Number,Last Modified
1,Frost Titan,m11,55,2026-01-01 10:00:00
1,Inferno Titan,m11,146,2026-01-02 10:00:00
1,Titania's Song,5ed,332,2026-01-03 10:00:00
1,Mulldrifter,mm2,51,2026-01-04 10:00:00
1,Hulldrifter,dft,300,2026-01-05 10:00:00
1,Kor Outfitter,zen,21,2026-01-06 10:00:00
`;

/** The names on the grid's tiles, in grid order. */
const names = (page: Page) => page.locator('main .grid > button > p:first-of-type').allTextContents();

// Opening an address, and typing into the search field, exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.search.with-filter at ${vp}: the filters narrow first and the search keeps, of what they leave, the cards needing the fewest typos, in the sort chosen: the mythic Titans by name; and of the common cards, Hulldrifter for "mulldrifter"`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?q=titan&rarity=mythic&sort=name' });
		// Titania's Song has "titan" too, but is rare.
		await expect.poll(() => names(page), 'mythic, by name').toEqual(['Frost Titan', 'Inferno Titan']);
		// Mulldrifter, typed right, is not common: of the common cards, the closest is a typo away.
		await page.goto(`${server.lanUrl}/?q=mulldrifter&rarity=common`);
		await ready(page);
		await expect.poll(() => names(page), 'common').toEqual(['Hulldrifter']);
	});

	test(`2b.library.search.with-filter-no-result at ${vp}: with a filter set, "xyzzy" leaves nothing; the empty state names the search and offers both Clear search and Clear filters`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?rarity=mythic' });
		if (VIEWPORTS[vp].viewport.width < 640)
			await press(page.getByRole('button', { name: 'Search', exact: true }));
		await page.getByPlaceholder('Search names and sets').fill('xyzzy');
		const main = page.locator('main');
		await expect(main.getByRole('heading', { name: /xyzzy/ }), 'the search left nothing').toBeVisible();
		await expect(main.getByRole('button', { name: 'Clear search' })).toBeVisible();
		await expect(main.getByRole('button', { name: 'Clear filters' })).toBeVisible();
	});
}
