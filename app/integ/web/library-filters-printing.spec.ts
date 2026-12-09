import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Inferno Titan in both printings; three foil cards, two of them single copies; two cards with more than one copy. */
const LIBRARY = `Count,Name,Edition,Collector Number,Foil
1,Inferno Titan,m11,146,
1,Inferno Titan,m11,146,foil
3,Kor Outfitter,zen,21,
1,Mox Jet,vma,6,foil
2,Force of Will,mp2,14,foil
1,Coral Eel,9ed,S3,
`;

/** The grid's tiles, sorted: the card's name, with "(foil)" when the tile says Foil. Read behind the open sheet. */
const shown = (page: Page) =>
	page.locator('main .grid > button').evaluateAll((tiles) =>
		tiles
			.map((tile) => {
				const name = tile.querySelector('p')?.textContent?.trim() ?? '';
				const foil = [...tile.querySelectorAll('span')].some((s) => s.textContent?.trim() === 'Foil');
				return foil ? `${name} (foil)` : name;
			})
			.sort(),
	);

async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

// The Printing choice and the "More than one copy" chip are in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.foil.foil at ${vp}: Foil in Printing shows the foil cards only`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(
			sheet.getByRole('group', { name: 'Foil' }).getByRole('button', { name: 'Foil', exact: true }),
		);
		await expect
			.poll(() => shown(page))
			.toEqual(['Force of Will (foil)', 'Inferno Titan (foil)', 'Mox Jet (foil)']);
	});

	test(`2b.library.filters.foil.nonfoil at ${vp}: Not foil in Printing shows the cards that are not foil only`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(
			sheet.getByRole('group', { name: 'Foil' }).getByRole('button', { name: 'Not foil', exact: true }),
		);
		await expect.poll(() => shown(page)).toEqual(['Coral Eel', 'Inferno Titan', 'Kor Outfitter']);
	});

	test(`2b.library.filters.multiples at ${vp}: More than one copy shows the cards held more than once`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'More than one copy', exact: true }));
		await expect.poll(() => shown(page)).toEqual(['Force of Will (foil)', 'Kor Outfitter']);
	});
}
