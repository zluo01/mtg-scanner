import type { Page } from '@playwright/test';
import { importCards, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test, VIEWPORTS } from '../harness/web.ts';

/** The view as a person sees it in the header: the search box and the filter chips; and the address. */
async function view(page: Page) {
	return {
		address: new URL(page.url()).search,
		search: await page.locator('header input[type="search"]').inputValue(),
		chips: await page
			.getByRole('button', { name: /^Remove filter / })
			.evaluateAll((chips) => chips.map((c) => c.getAttribute('aria-label'))),
	};
}

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.url.reload-keeps-view at ${vp}: a search, a sort and filters with awkward values survive a reload`, async ({
		server,
		open,
	}) => {
		const colossus = await printing('10e', '317★');
		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n1,Wings of Aesthir,me2,199\n1,Colossus of Sardia,10e,317★\n1,Kor Outfitter,zen,21\n',
		);
		const page = await open(server, vp);
		// A sort, two artists (one with a comma in the name), then a set code and a number with a star.
		await press(page.getByRole('button', { name: /^Sort:/ }));
		await press(page.getByRole('dialog', { name: 'Sort cards' }).getByRole('button', { name: 'Name' }));
		await press(page.getByRole('button', { name: /^Filters/ }));
		const filters = page.getByRole('dialog', { name: 'Filters' });
		for (const artist of ['Edward P. Beard, Jr.', colossus.artist!]) {
			await press(filters.locator('label', { hasText: artist }).getByRole('checkbox'));
		}
		if (VIEWPORTS[vp].hasTouch) await press(filters.getByRole('button', { name: /^Show / }));
		else await page.keyboard.press('Escape');
		await expect(filters).toBeHidden();
		// Below 640 px the search box opens from the header's search button.
		if (VIEWPORTS[vp].viewport.width < 640)
			await press(page.getByRole('button', { name: 'Search', exact: true }));
		else await press(page.getByPlaceholder('Search names and sets'));
		await page.keyboard.type('10e 317★');
		// The view lives in the address (README.md, Find): wait for the search to have reached it.
		await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('10e 317★');
		const before = await view(page);
		expect(before.search).toBe('10e 317★');
		expect(before.chips).toEqual(['Remove filter Edward P. Beard, Jr.', `Remove filter ${colossus.artist}`]);

		await page.reload();
		await ready(page);

		expect(await view(page), 'the same search, filters and address').toEqual(before);
		await expect(page.getByRole('button', { name: 'Sort: Name' }), 'the same sort').toBeVisible();
		await expect(
			page.locator('header').getByText('1 of 3', { exact: true }),
			'one card of three',
		).toBeVisible();
	});
}
