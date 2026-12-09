import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** The rows of the sheet's Set or Artist list. */
const list = (sheet: Locator, title: 'Set' | 'Artist') =>
	sheet
		.locator('section')
		.filter({ has: sheet.page().getByRole('heading', { name: title, exact: true }) })
		.locator('li label');

/** Each row's name and count (its first and last text), sorted by name. */
const rows = (sheet: Locator, title: 'Set' | 'Artist') =>
	list(sheet, title).evaluateAll((labels) =>
		labels
			.map((l) => {
				const spans = [...l.querySelectorAll('span')].map((s) => s.textContent ?? '');
				return [spans[0], spans.at(-1)];
			})
			.sort((a, b) => (a[0]! < b[0]! ? -1 : 1)),
	);

/** One copy of each, so a count is the same whether it counts cards or copies. Sets and artists from the index. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Henge of Ramos,mmq,318
1,Puppet's Verdict,mmq,208
1,Tormented Angel,uds,22
1,Path of Peril,vow,373
1,Thermokarst,ice,268
1,Kor Outfitter,zen,21
1,Reconnaissance Mission,40k,193
1,Canoptek Wraith,40k,153★
`;

/** Six cards in six sets by six artists (from the index), and a seventh in another set by another artist. */
const SIX = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
1,Wings of Aesthir,me2,199
1,Kor Outfitter,zen,21
1,Thermokarst,ice,268
1,Thorntooth Witch,lrw,144
1,Path of Peril,vow,373
`;
const SEVENTH = "Count,Name,Edition,Collector Number\n1,Siren's Call,ced,78\n";

// Opening the filter sheet exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.set-list at ${vp}: the Set list holds the sets in the library, each named by its set name, with its count`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		expect(await rows(sheet, 'Set')).toEqual([
			['Ice Age', '1'],
			['Innistrad: Crimson Vow', '1'],
			['Mercadian Masques', '2'],
			["Urza's Destiny", '1'],
			['Warhammer 40,000 Commander', '2'],
			['Zendikar', '1'],
		]);
	});

	test(`2b.library.filters.artist-list at ${vp}: the Artist list holds the artists in the library, each with its count`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		expect(await rows(sheet, 'Artist')).toEqual([
			['Billy Christian', '1'],
			['Edward P. Beard, Jr.', '2'],
			['Greg Hildebrandt & Tim Hildebrandt', '1'],
			['Hector Ortiz', '1'],
			["Kasia 'Kafis' Zielińska", '1'],
			['Ken Meyer, Jr.', '1'],
			['Kieran Yanner', '1'],
		]);
	});

	test(`2b.library.filters.find-box-threshold at ${vp}: the Set and Artist lists get a find box only past six entries`, async ({
		server,
		open,
	}) => {
		await importCards(server, SIX);
		const page = await open(server, vp);
		let sheet = await openFilters(page);
		await expect(list(sheet, 'Set'), 'six sets').toHaveCount(6);
		await expect(list(sheet, 'Artist'), 'six artists').toHaveCount(6);
		await expect(sheet.getByRole('searchbox'), 'no find box at six').toHaveCount(0);

		await importCards(server, SEVENTH, 'add');
		await page.reload();
		await ready(page);
		sheet = await openFilters(page);
		await expect(sheet.getByPlaceholder('Find a set'), 'seven sets').toBeVisible();
		await expect(sheet.getByPlaceholder('Find an artist'), 'seven artists').toBeVisible();
	});

	test(`2b.library.filters.empty-library-sheet at ${vp}: an empty library's filter sheet offers no set and no artist, and shows no Set or Artist section at all`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await expect(
			sheet.getByRole('heading', { name: 'Rarity', exact: true }),
			'the sheet is drawn',
		).toBeVisible();
		await expect(sheet.getByRole('checkbox'), 'nothing to tick').toHaveCount(0);
		await expect(sheet.getByRole('heading', { name: 'Set', exact: true }), 'no Set section').toHaveCount(0);
		await expect(
			sheet.getByRole('heading', { name: 'Artist', exact: true }),
			'no Artist section',
		).toHaveCount(0);
	});
}
