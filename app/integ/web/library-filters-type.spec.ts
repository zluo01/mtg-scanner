import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * Type lines from the index. Invasion of Tolvada is "Battle — Siege // Enchantment": its back face is
 * an enchantment.
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Siren's Call,ced,78
1,Thermokarst,ice,268
1,Black Lotus,vma,4
1,Moonlit Wake,mmq,29
1,Liliana of the Dark Realms,m14,102
1,Forest,5ed,446
1,Invasion of Tolvada,mom,241
1,Ornithopter,mps,42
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

const BY_TYPE: Record<string, string[]> = {
	Creature: ['Kor Outfitter', 'Nicol Bolas', 'Ornithopter'],
	Instant: ["Siren's Call"],
	Sorcery: ['Thermokarst'],
	Artifact: ['Black Lotus', 'Ornithopter'],
	Enchantment: ['Invasion of Tolvada', 'Moonlit Wake'],
	Planeswalker: ['Liliana of the Dark Realms'],
	Land: ['Forest'],
	Battle: ['Invasion of Tolvada'],
};

// The type chips are pressed in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.type.each at ${vp}: each card type shows the cards whose type line, on either face, has that word`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		for (const [type, cards] of Object.entries(BY_TYPE)) {
			const chip = sheet.getByRole('button', { name: type, exact: true });
			await press(chip);
			await expect.poll(() => shown(page), type).toEqual(cards);
			await press(chip);
		}
	});

	test(`2b.library.filters.type.legendary at ${vp}: Legendary counts as a type and shows the legendary cards`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await press(sheet.getByRole('button', { name: 'Legendary', exact: true }));
		await expect.poll(() => shown(page)).toEqual(['Liliana of the Dark Realms', 'Nicol Bolas']);
	});
}
