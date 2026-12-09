import type { Page } from '@playwright/test';
import { importCards, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, runClockOut, test } from '../harness/web.ts';

// The test looks for something that must not happen after a reload (the sheet open again, something
// stored). It takes the page's clock before the reload (it holds in the reloaded page) and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") before it looks.
// What the reload sets going: the app starts again, reads the view from the address and loads the
// library, whose answer has come before the look (ready: no spinner); no timer and no animation. None of
// it is on the README's list of what a turn does not wait for.

/**
 * The view as the page holds it: the address, the search box and the filter chips (read by CSS: with a
 * sheet open, the page behind it is inert).
 */
async function view(page: Page) {
	return {
		address: new URL(page.url()).search,
		search: await page.locator('header input[type="search"]').inputValue(),
		chips: await page.locator('header button[aria-label^="Remove filter "]').allTextContents(),
	};
}

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.reload at ${vp}: a reload with a card's detail open keeps the view in the address (an artist with a comma among it) and drops the open sheet; nothing stored changes`, async ({
		server,
		open,
	}) => {
		const wings = await printing('me2', '199');
		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n1,Wings of Aesthir,me2,199\n1,Kor Outfitter,zen,21\n',
		);
		// A search, a sort and the artist "Edward P. Beard, Jr.", whose comma the address escapes.
		const path = `/?${new URLSearchParams({ q: 'wings', sort: 'name', artist: 'Edward P. Beard%2C Jr.' })}`;
		const page = await open(server, vp, { path });
		await press(page.locator('main').getByRole('button', { name: wings.name, exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(detail.getByRole('heading', { level: 2, name: wings.name })).toBeVisible();
		const before = await view(page);
		expect(before.chips, 'one chip, the artist whole').toEqual([wings.artist]);
		const stored = snapshot(server);
		await page.clock.install();

		await page.reload();
		await ready(page);
		await runClockOut(page);

		expect(await view(page), 'the same address, search and filters').toEqual(before);
		await expect(page.getByRole('button', { name: 'Sort: Name' }), 'the same sort').toBeVisible();
		await expect(detail, 'a reload drops the open sheet').toBeHidden();
		expect(snapshot(server)).toEqual(stored);
	});
}
