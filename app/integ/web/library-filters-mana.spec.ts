import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Mana values from the index: 0, 1, 2, 3, 4, 5, 6 and 8. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Ornithopter,mps,42
1,Siren's Call,ced,78
1,Kor Outfitter,zen,21
1,Puppet's Verdict,mmq,208
1,Tormented Angel,uds,22
1,Bubbling Beebles,uds,29
1,Inferno Titan,m11,146
1,Nicol Bolas,chr,81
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

const BY_VALUE: Record<string, string[]> = {
	'0': ['Ornithopter'],
	'1': ["Siren's Call"],
	'2': ['Kor Outfitter'],
	'3': ["Puppet's Verdict"],
	'4': ['Tormented Angel'],
	'5': ['Bubbling Beebles'],
};

// The mana value chips are pressed in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.mv.single at ${vp}: each of 0 to 5 shows the cards of that mana value`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		for (const [value, cards] of Object.entries(BY_VALUE)) {
			const chip = sheet.getByRole('button', { name: value, exact: true });
			await press(chip);
			await expect.poll(() => shown(page), `mana value ${value}`).toEqual(cards);
			await press(chip);
		}
	});

	test(`2b.library.filters.mv.6plus at ${vp}: 6+ shows the cards of mana value 6 or more`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: '6+', exact: true }));
		await expect.poll(() => shown(page)).toEqual(['Inferno Titan', 'Nicol Bolas']);
	});
}
