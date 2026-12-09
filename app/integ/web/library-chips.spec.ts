import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Mercadian Masques and Urza's Destiny are in the library, so their chips carry the set names. */
const LIBRARY = `Count,Name,Edition,Collector Number,Foil
1,Henge of Ramos,mmq,318,
1,Moonlit Wake,mmq,29,
1,Tormented Angel,uds,22,
2,Force of Will,mp2,14,foil
1,Ornithopter,mps,42,
`;
const BEARD = 'Edward P. Beard, Jr.';
const HILDEBRANDT = 'Greg Hildebrandt & Tim Hildebrandt';

/** The address's parameters. */
const address = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

/** The removable chips under the toolbar, and their labels. */
const chip = (page: Page, label: string) =>
	page.getByRole('button', { name: `Remove filter ${label}`, exact: true });
const chips = (page: Page) => page.getByRole('button', { name: /^Remove filter / });

/** An address with these filters, a facet's values joined with commas (a comma inside one escaped). */
const at = (filters: Record<string, string>) => `/?${new URLSearchParams(filters)}`;

// The chips are pressed in the header, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.chips.labels at ${vp}: every active filter value has a removable chip under the toolbar, with a Clear all`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const path = at({
			q: 'a',
			sort: 'name',
			copies: 'multi',
			foil: 'nonfoil',
			color: 'W,U',
			mv: '3,6+',
			rarity: 'rare',
			type: 'creature',
			set: 'mmq',
			artist: 'Edward P. Beard%2C Jr.',
		});
		const page = await open(server, vp, { path });
		const labels = await chips(page).allTextContents();
		const values = [
			'More than one copy',
			'Not foil',
			'White',
			'Blue',
			'3',
			'6+',
			'Rare',
			'Creature',
			'Mercadian Masques',
			BEARD,
		];
		expect(labels, 'one chip per value').toHaveLength(values.length);
		for (const v of values)
			expect(
				labels.filter((l) => l.includes(v)),
				`the chip for ${v}`,
			).toHaveLength(1);

		const clearAll = page.getByRole('button', { name: 'Clear all' });
		await expect(clearAll).toBeVisible();
		const toolbar = (await page.getByRole('button', { name: /^Filters/ }).boundingBox())!;
		const row = (await clearAll.boundingBox())!;
		expect(row.y, 'under the toolbar').toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
	});

	test(`2b.library.chips.remove-one at ${vp}: a chip removes its own value and nothing else`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const artist = `Edward P. Beard%2C Jr.,${HILDEBRANDT}`;
		const page = await open(server, vp, { path: at({ set: 'mmq,uds', artist }) });
		await press(chip(page, "Urza's Destiny"));
		await expect.poll(() => address(page)).toEqual({ set: 'mmq', artist });
		expect((await chips(page).allTextContents()).sort()).toEqual([BEARD, HILDEBRANDT, 'Mercadian Masques']);
	});

	test(`2b.library.chips.remove-copies at ${vp}: the "More than one copy" chip removes that filter and leaves the others`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, {
			path: at({ rarity: 'special', foil: 'foil', copies: 'multi', color: 'U' }),
		});
		await press(chip(page, 'More than one copy'));
		await expect.poll(() => address(page)).toEqual({ rarity: 'special', foil: 'foil', color: 'U' });
	});

	test(`2b.library.chips.remove-foil at ${vp}: the Foil chip removes that filter and leaves the others`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, {
			path: at({ rarity: 'special', color: 'U', foil: 'foil', copies: 'multi' }),
		});
		await press(chip(page, 'Foil'));
		await expect.poll(() => address(page)).toEqual({ rarity: 'special', color: 'U', copies: 'multi' });
	});

	test(`2b.library.chips.clear-all at ${vp}: Clear all removes every filter and keeps the search and the sort, which are not filters`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, {
			path: at({ q: 'a', sort: 'name', rarity: 'rare', foil: 'nonfoil', copies: 'multi' }),
		});
		await press(page.getByRole('button', { name: 'Clear all' }));
		await expect.poll(() => address(page)).toEqual({ q: 'a', sort: 'name' });
		await expect(chips(page)).toHaveCount(0);
	});
}
