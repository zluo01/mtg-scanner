import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * Thirteen sets and fourteen artists, so that both lists have a find box (past six). Among them, from
 * the index: Warhammer 40,000 Commander (40k, two cards), Commander Legends: Battle for Baldur's Gate,
 * Global Series Jiang Yanggu & Mu Yanling, Vintage Masters (vma), Ninth Edition (9ed); David O'Connor,
 * William O'Connor, Edward P. Beard, Jr., Ken Meyer, Jr., and three artists with an "&", one of them
 * Paolo Parente & Brian Snõddy.
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Reconnaissance Mission,40k,193
1,Canoptek Wraith,40k,153★
1,"Gorion, Wise Mentor",clb,276
1,Qilin's Blessing,gs1,14
1,Black Lotus,vma,4
1,Coral Eel,9ed,S3
1,Kor Outfitter,zen,21
1,Tormented Angel,uds,22
1,Henge of Ramos,mmq,318
1,Forest,5ed,446
1,Thorntooth Witch,lrw,144
1,Thermokarst,ice,268
1,Hamletback Goliath,m13,136
1,"Ith, High Arcanist",plst,TSP-241
`;

async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** The sheet's Set or Artist list. */
const section = (sheet: Locator, title: 'Set' | 'Artist') =>
	sheet.locator('section').filter({ has: sheet.page().getByRole('heading', { name: title, exact: true }) });

/** The names the list shows, sorted. */
const names = async (list: Locator) =>
	(await list.locator('li label > span:first-of-type').allTextContents()).sort();

const SETS: [string, string[]][] = [
	['40,', ['Warhammer 40,000 Commander']],
	["baldur's", ["Commander Legends: Battle for Baldur's Gate"]],
	['& mu', ['Global Series Jiang Yanggu & Mu Yanling']],
	['VMA', ['Vintage Masters']],
	['  vintage  ', ['Vintage Masters']],
	['9', ['Ninth Edition']],
];

const ARTISTS: [string, string[]][] = [
	["o'connor", ["David O'Connor", "William O'Connor"]],
	['jr.', ['Edward P. Beard, Jr.', 'Ken Meyer, Jr.']],
	[
		'&',
		['Greg Hildebrandt & Tim Hildebrandt', 'Paolo Parente & Brian Snõddy', 'Zoltan Boros & Gabor Szikszai'],
	],
	['SNÕDDY', ['Paolo Parente & Brian Snõddy']],
];

// Typing into a find box and ticking a row exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.find-set at ${vp}: "Find a set" keeps the sets whose name or code holds the text, whatever its case and the spaces around it; nothing matching says so`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const list = section(await openFilters(page), 'Set');
		const find = list.getByPlaceholder('Find a set');
		for (const [text, sets] of SETS) {
			await find.fill(text);
			await expect.poll(() => names(list), JSON.stringify(text)).toEqual(sets);
		}
		await find.fill('zzz');
		await expect.poll(() => names(list), '"zzz"').toEqual([]);
		await expect(list.getByText('Nothing matches')).toBeVisible();
	});

	test(`2b.library.filters.find-artist at ${vp}: "Find an artist" narrows the list by the artist's name, whatever its case; nothing matching says so`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const list = section(await openFilters(page), 'Artist');
		const find = list.getByPlaceholder('Find an artist');
		for (const [text, artists] of ARTISTS) {
			await find.fill(text);
			await expect.poll(() => names(list), JSON.stringify(text)).toEqual(artists);
		}
		await find.fill('zzz');
		await expect.poll(() => names(list), '"zzz"').toEqual([]);
		await expect(list.getByText('Nothing matches')).toBeVisible();
	});

	test(`2b.library.filters.tick-while-narrowed at ${vp}: a set ticked in a narrowed list is selected, and stays ticked when the whole list returns`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const list = section(await openFilters(page), 'Set');
		await list.getByPlaceholder('Find a set').fill('40,');
		await press(list.locator('label', { hasText: 'Warhammer 40,000 Commander' }));
		await expect
			.poll(async () =>
				(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort(),
			)
			.toEqual(['Canoptek Wraith', 'Reconnaissance Mission']);
		await list.getByPlaceholder('Find a set').fill('');
		await expect.poll(() => names(list).then((n) => n.length), 'the whole list').toBe(13);
		await expect(
			list.locator('label', { hasText: 'Warhammer 40,000 Commander' }).getByRole('checkbox'),
		).toBeChecked();
	});
}
