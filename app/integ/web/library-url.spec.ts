import type { Page } from '@playwright/test';
import { importCards, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test, VIEWPORTS, type Viewport } from '../harness/web.ts';

/**
 * From the index: three sets whose names carry a comma and an apostrophe (40k, "Warhammer 40,000
 * Commander"; uds, "Urza's Destiny"; mmq), artists with a comma (Edward P. Beard, Jr.) and an
 * ampersand (Greg Hildebrandt & Tim Hildebrandt), and collector numbers with a star.
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Wings of Aesthir,me2,199
1,Tormented Angel,uds,22
3,Bubbling Beebles,uds,29
1,Reconnaissance Mission,40k,193
1,Canoptek Wraith,40k,153★
1,Henge of Ramos,mmq,318
1,Puppet's Verdict,mmq,208
1,Rogue Kavu,9ed,213
1,Rogue Kavu,9ed,213★
2,Kor Outfitter,zen,21
1,Forest,5ed,446
`;

/** The search field: below 640 px it is behind the header's Search button. */
async function searchField(page: Page, vp: Viewport) {
	if (VIEWPORTS[vp].viewport.width < 640)
		await press(page.getByRole('button', { name: 'Search', exact: true }));
	return page.getByPlaceholder('Search names and sets');
}

/** The tiles on the grid: name and set label. */
const tiles = (page: Page) =>
	page
		.locator('main .grid > button')
		.evaluateAll((all) =>
			all.map((t) =>
				[...t.querySelectorAll('p')].map((p) => p.textContent?.replace(/\s+/g, ' ').trim()).join(' | '),
			),
		);

// Opening an address exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.url.every-key at ${vp}: an address with every key, an artist with a comma and one with an ampersand among them, gives that search, that sort and exactly those filters`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const sets = await Promise.all(
			['40k 193', 'uds 22', 'mmq 318'].map((p) => printing(...(p.split(' ') as [string, string]))),
		);
		const page = await open(server, vp, {
			path: '/?q=a&sort=name&set=40k%2Cuds%2Cmmq&rarity=rare%2Ccommon%2Cuncommon&type=creature%2Cinstant&artist=Edward+P.+Beard%252C+Jr.%2CGreg+Hildebrandt+%26+Tim+Hildebrandt%2CHector+Ortiz&color=W%2CU%2CR%2CC&mv=3%2C4%2C6%2B&foil=nonfoil&copies=multi',
		});

		await expect(page.getByRole('button', { name: 'Sort: Name' }), 'the sort').toBeVisible();
		// The filters, as the filter sheet shows them: the values pressed and the boxes ticked, and no other.
		await press(page.getByRole('button', { name: /^Filters/ }));
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		const pressed = ['White', 'Blue', 'Red', 'Colorless', '3', '4', '6+', 'Common', 'Uncommon', 'Rare'];
		pressed.push('Creature', 'Instant', 'Not foil', 'More than one copy');
		for (const name of pressed) {
			await expect(sheet.getByRole('button', { name, exact: true }), name).toHaveAttribute(
				'aria-pressed',
				'true',
			);
		}
		await expect(sheet.locator('button[aria-pressed="true"]'), 'nothing else pressed').toHaveCount(
			pressed.length,
		);
		const ticked = [
			...sets.map((p) => p.set_name!),
			'Edward P. Beard, Jr.',
			'Greg Hildebrandt & Tim Hildebrandt',
		];
		ticked.push('Hector Ortiz');
		for (const name of ticked) {
			await expect(sheet.locator('label', { hasText: name }).getByRole('checkbox'), name).toBeChecked();
		}
		await expect(sheet.getByRole('checkbox', { checked: true }), 'nothing else ticked').toHaveCount(
			ticked.length,
		);
		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		await expect(await searchField(page, vp), 'the search').toHaveValue('a');
	});

	test(`2b.library.url.query-encoded at ${vp}: a search given encoded in the address (a star, a set and number with a star, a set and number joined by #) is the decoded text, and finds what that text finds`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const [kavu, kor] = [await printing('9ed', '213★'), await printing('zen', '21')];
		const cases: [address: string, text: string, found: string[]][] = [
			['?q=%E2%98%85', '★', []],
			['?q=9ed+213%E2%98%85', '9ed 213★', [`${kavu.name} | 9ED 213★`]],
			['?q=zen%2321', 'zen#21', [`${kor.name} | ZEN 21`]],
		];
		const page = await open(server, vp);
		for (const [address, text, found] of cases) {
			await page.goto(`${server.lanUrl}/${address}`);
			await ready(page);
			await expect(await searchField(page, vp), address).toHaveValue(text);
			await expect.poll(() => tiles(page), address).toEqual(found);
		}
	});
}
