import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

/** Eight sets and twelve artists, so that both lists have a find box (past six); Abu Ja'far is by Ken Meyer, Jr. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Frost Titan,m11,55
1,Black Lotus,vma,4
1,Arid Mesa,zen,211
1,Little Girl,unh,16
1,Pacifism,m11,23
1,"Kozilek, Butcher of Truth",roe,6
1,Abu Ja'far,arn,1
1,Lotus Cobra,zen,168
1,Hamletback Goliath,m13,136
1,Inferno Titan,m11,146
1,Force of Will,mp2,14
`;
/** Two filters, ticked: a set and an artist with a comma in the name (escaped in the address). */
const FILTERS = { set: 'm11', artist: 'Ken Meyer%2C Jr.' };

/*
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against this action: Close closes the sheet with `dialog.close()`, which drops its content, and the
 * toolbar's Filters opens it again with `showModal()`, its lists made anew from the library and the
 * address (the opening animation is removed under the reduced motion the harness emulates). It sets no
 * timer, frame or transition, no SVG, shadow-root or endless animation, no smooth scroll and no
 * request.
 */
/** The filter sheet, opened from the toolbar. */
async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** The ticked rows of the sheet's lists, by their label. */
const ticked = (sheet: Locator) =>
	sheet
		.locator('li label')
		.filter({ has: sheet.page().locator('input:checked') })
		.locator('span:first-of-type')
		.allTextContents();

// The sheet's Close and the toolbar's Filters exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.sheet.filters.reopen at ${vp}: after Close and opening the filter sheet again, both find boxes are empty and the ticked filters are still ticked`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: `/?${new URLSearchParams(FILTERS)}` });
		let sheet = await openFilters(page);
		const before = (await ticked(sheet)).sort();
		expect(before, 'the two filters ticked').toEqual(['Ken Meyer, Jr.', 'Magic 2011']);
		const address = page.url();
		// The state of the route: text in both find boxes ("m" in Find a set) and the body scrolled to 500 px.
		await sheet.getByPlaceholder('Find a set').fill('m');
		await sheet.getByPlaceholder('Find an artist').fill('o');
		await sheet.locator('.sheet-panel > .overflow-y-auto').evaluate((body) => {
			body.scrollTop = 500;
		});

		// The ticked filters must stay as they are: the page's clock in the test's hands.
		await page.clock.install();

		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		sheet = await openFilters(page);

		await runClockOut(page);
		await expect(sheet.getByPlaceholder('Find a set'), 'Find a set empty').toHaveValue('');
		await expect(sheet.getByPlaceholder('Find an artist'), 'Find an artist empty').toHaveValue('');
		expect((await ticked(sheet)).sort(), 'the same filters ticked').toEqual(before);
		expect(page.url(), 'and in the address').toBe(address);
	});
}
