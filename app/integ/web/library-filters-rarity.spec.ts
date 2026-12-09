import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Rarities from the index: common, uncommon, rare, mythic, then two special and two bonus cards. */
const FOUR = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Thermokarst,ice,268
1,Puppet's Verdict,mmq,208
1,Inferno Titan,m11,146
`;
const LIBRARY = `${FOUR}1,Force of Will,mp2,14
1,Ornithopter,mps,42
1,Black Lotus,vma,4
1,Mox Jet,vma,6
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

const BY_RARITY: Record<string, string[]> = {
	Common: ['Kor Outfitter'],
	Uncommon: ['Thermokarst'],
	Rare: ["Puppet's Verdict"],
	Mythic: ['Inferno Titan'],
};

// The rarity chips are pressed in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.rarity.each at ${vp}: each of Common, Uncommon, Rare and Mythic shows the cards of that rarity`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		for (const [rarity, cards] of Object.entries(BY_RARITY)) {
			const chip = sheet.getByRole('button', { name: rarity, exact: true });
			await press(chip);
			await expect.poll(() => shown(page), rarity).toEqual(cards);
			await press(chip);
		}
	});

	test(`2b.library.filters.rarity.special at ${vp}: Special shows the cards of rarity special`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'Special', exact: true }));
		await expect.poll(() => shown(page)).toEqual(['Force of Will', 'Ornithopter']);
	});

	test(`2b.library.filters.rarity.bonus at ${vp}: Bonus shows the cards of rarity bonus`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'Bonus', exact: true }));
		await expect.poll(() => shown(page)).toEqual(['Black Lotus', 'Mox Jet']);
	});

	test(`2b.library.filters.rarity.always-shown at ${vp}: all six rarities are offered to a library holding only common, uncommon, rare and mythic cards`, async ({
		server,
		open,
	}) => {
		await importCards(server, FOUR);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		const rarity = sheet
			.locator('section')
			.filter({ has: page.getByRole('heading', { name: 'Rarity', exact: true }) });
		expect((await rarity.getByRole('button').allTextContents()).sort()).toEqual([
			'Bonus',
			'Common',
			'Mythic',
			'Rare',
			'Special',
			'Uncommon',
		]);
	});
}
