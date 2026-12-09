import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** The names on the grid's tiles, sorted; the grid is read behind the open sheet. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** Press each control, check the grid, then press them again to leave no filter behind. */
async function both(page: Page, controls: Locator[], cards: string[], what: string) {
	for (const c of controls) await press(c);
	await expect.poll(() => shown(page), what).toEqual(cards);
	for (const c of controls) await press(c);
}

/** Colours and types from the index: W creature, R creature, U creature, B legendary planeswalker, U instant, colourless artifact creature, UB creature, R instant. */
const OR_LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Inferno Titan,m11,146
1,Coral Eel,9ed,S3
1,Liliana of the Dark Realms,m14,102
1,Siren's Call,ced,78
1,Ornithopter,mps,42
1,Shadowmage Infiltrator,tsb,99
1,Puppet's Verdict,mmq,208
`;

/**
 * From the index: Kor Outfitter W common; Gorion WUG rare; Puppet's Verdict R rare, mana value 3;
 * Inferno Titan R mythic, 6; World Breaker colourless, 7. Force of Will foil x2, Mox Jet foil x1,
 * Bubbling Beebles x3.
 */
const AND_LIBRARY = `Count,Name,Edition,Collector Number,Foil
1,Kor Outfitter,zen,21,
1,"Gorion, Wise Mentor",clb,276,
1,Puppet's Verdict,mmq,208,
1,Inferno Titan,m11,146,
1,World Breaker,ogw,126,
2,Force of Will,mp2,14,foil
1,Mox Jet,vma,6,foil
3,Bubbling Beebles,uds,29,
`;

/** A battle (white and black), a green sorcery and a white creature: no green battle. */
const NONE_LIBRARY = `Count,Name,Edition,Collector Number
1,Invasion of Tolvada,mom,241
1,Thermokarst,ice,268
1,Kor Outfitter,zen,21
`;

const FILTER_KEYS = ['set', 'rarity', 'type', 'artist', 'color', 'mv', 'foil', 'copies'];

// The chips are pressed in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.or-within at ${vp}: two values of one facet show the cards that have either`, async ({
		server,
		open,
	}) => {
		await importCards(server, OR_LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		const chip = (name: string) => sheet.getByRole('button', { name, exact: true });
		await both(
			page,
			[chip('White'), chip('Red')],
			['Inferno Titan', 'Kor Outfitter', "Puppet's Verdict"],
			'White or Red',
		);
		await both(
			page,
			[chip('Creature'), chip('Legendary')],
			[
				'Coral Eel',
				'Inferno Titan',
				'Kor Outfitter',
				'Liliana of the Dark Realms',
				'Ornithopter',
				'Shadowmage Infiltrator',
			],
			'Creature or Legendary',
		);
		await both(
			page,
			[chip('Colorless'), chip('Multicolor')],
			['Ornithopter', 'Shadowmage Infiltrator'],
			'Colorless or Multicolor',
		);
	});

	test(`2b.library.filters.and-across at ${vp}: values of two facets show only the cards that have both`, async ({
		server,
		open,
	}) => {
		await importCards(server, AND_LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		const chip = (name: string) => sheet.getByRole('button', { name, exact: true });
		const printing = sheet.getByRole('group', { name: 'Foil' });
		await both(page, [chip('White'), chip('Rare')], ['Gorion, Wise Mentor'], 'White and Rare');
		await both(page, [chip('6+'), chip('Red')], ['Inferno Titan'], '6+ and Red');
		await press(printing.getByRole('button', { name: 'Foil', exact: true }));
		await press(chip('More than one copy'));
		await expect.poll(() => shown(page), 'Foil and More than one copy').toEqual(['Force of Will']);
	});

	test(`2b.library.filters.no-result at ${vp}: filters that leave nothing read "0 of N"; the footer button only closes; the empty state says it was the filters, and Clear filters removes them all`, async ({
		server,
		open,
	}) => {
		await importCards(server, NONE_LIBRARY);
		const page = await open(server, vp);
		const count = page.locator('header .h-12 > span');
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'Battle', exact: true }));
		await press(sheet.getByRole('button', { name: 'Green', exact: true }));
		const address = () => Object.fromEntries(new URL(page.url()).searchParams);
		await expect.poll(address).toEqual({ type: 'battle', color: 'G' });
		await expect(count).toHaveText('0 of 3');

		// The footer's primary button, on the right of the action bar (Phase 5, Visual design).
		await press(sheet.locator('.sheet-panel > div').last().getByRole('button').last());
		await expect(sheet).toBeHidden();
		expect(address(), 'the filters as they were').toEqual({ type: 'battle', color: 'G' });
		await expect(count).toHaveText('0 of 3');
		await expect(page.getByRole('heading', { name: 'Nothing matches these filters' })).toBeVisible();

		await press(page.locator('main').getByRole('button', { name: 'Clear filters' }));
		await expect.poll(() => FILTER_KEYS.filter((k) => new URL(page.url()).searchParams.has(k))).toEqual([]);
		await expect(count).toHaveText('3 cards');
	});
}
