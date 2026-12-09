import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Colours from the index: W, U, B, R, G, then UBR, UB, and two colourless cards. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Coral Eel,9ed,S3
1,Liliana of the Dark Realms,m14,102
1,Inferno Titan,m11,146
1,Thermokarst,ice,268
1,Nicol Bolas,chr,81
1,Shadowmage Infiltrator,tsb,99
1,Ornithopter,mps,42
1,Forest,5ed,446
`;

/** The names on the grid's tiles, sorted; the grid is read behind the open sheet. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

const BY_COLOUR: Record<string, string[]> = {
	White: ['Kor Outfitter'],
	Blue: ['Coral Eel', 'Nicol Bolas', 'Shadowmage Infiltrator'],
	Black: ['Liliana of the Dark Realms', 'Nicol Bolas', 'Shadowmage Infiltrator'],
	Red: ['Inferno Titan', 'Nicol Bolas'],
	Green: ['Thermokarst'],
};

// The colour chips are pressed in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.color.single at ${vp}: each colour shows the cards of that colour, multicoloured ones included, the grid updating behind the open sheet`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		for (const [colour, cards] of Object.entries(BY_COLOUR)) {
			const chip = sheet.getByRole('button', { name: colour, exact: true });
			await press(chip);
			await expect.poll(() => shown(page), colour).toEqual(cards);
			await press(chip);
		}
		await expect(sheet, 'all of it with the sheet open').toBeVisible();
	});

	test(`2b.library.filters.color.colorless at ${vp}: Colorless shows the cards with no colour`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'Colorless', exact: true }));
		await expect.poll(() => shown(page)).toEqual(['Forest', 'Ornithopter']);
	});

	test(`2b.library.filters.color.multicolor at ${vp}: Multicolor shows the cards of two or more colours`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'Multicolor', exact: true }));
		await expect.poll(() => shown(page)).toEqual(['Nicol Bolas', 'Shadowmage Infiltrator']);
	});
}
