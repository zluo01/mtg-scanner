import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, test, VIEWPORTS } from '../harness/web.ts';

/** Eleven cards, more than the widest grid has columns. */
const ELEVEN = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
1,Azusa's Many Journeys,neo,172
1,Wings of Aesthir,me2,199
1,Lightning Bolt,2ed,162
1,Llanowar Elves,2ed,211
1,Karn Scion of Urza,dom,1
1,Karn the Great Creator,war,1
1,Acclaimed Contender,eld,1
1,Alseid of Life's Bounty,thb,1
1,Adaptive Shimmerer,iko,1
1,Axgard Braggart,khm,1
`;

/** The route's sweep of window widths, across every breakpoint and back. */
const WIDTHS = [380, 399, 400, 639, 640, 1023, 1024, 1279, 1280, 1920, 400];

/**
 * Phase 6, Configuration, Viewports: two columns below 400 px, three to 639, four from 640 to 1023,
 * five from 1024 (the tablet), six from 1280.
 */
const columnsAt = (width: number) =>
	width < 400 ? 2 : width < 640 ? 3 : width < 1024 ? 4 : width < 1280 ? 5 : 6;

/** Resize the window, and wait for the page to lay out at the new width. */
async function resize(page: Page, width: number, height: number) {
	await page.setViewportSize({ width, height });
	await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
	await page.evaluate(
		() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
	);
}

// A window is resized only where there is one to resize: the three viewports with a mouse.
for (const vp of MOUSE_VIEWPORTS) {
	const { height } = VIEWPORTS[vp].viewport;

	test(`2b.window.resize.grid-columns at ${vp}: resized through 380, 399, 400, 639, 640, 1023, 1024, 1279, 1280, 1920 and back to 400 px, the grid has 2, 3, 4, 5 and 6 columns at the stated widths, with no horizontal scroll`, async ({
		server,
		open,
	}) => {
		await importCards(server, ELEVEN);
		const page = await open(server, vp);
		for (const width of WIDTHS) {
			await resize(page, width, height);
			const seen = await page.evaluate(() => ({
				columns: getComputedStyle(document.querySelector('main .grid')!).gridTemplateColumns.split(' ')
					.length,
				sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
			}));
			expect(seen, `at ${width} px`).toEqual({ columns: columnsAt(width), sideways: false });
		}
	});

	test(`2b.window.resize.search-field at ${vp}: resized through the same widths, the header has the search icon below 640 px and the inline search field from 640 px`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const icon = page.getByRole('button', { name: 'Search', exact: true });
		const field = page.getByPlaceholder('Search names and sets');
		for (const width of WIDTHS) {
			await resize(page, width, height);
			if (width < 640) {
				await expect(icon, `at ${width} px: the icon`).toBeVisible();
				await expect(field, `at ${width} px: no field`).toBeHidden();
			} else {
				await expect(field, `at ${width} px: the field`).toBeVisible();
				await expect(icon, `at ${width} px: no icon`).toBeHidden();
			}
		}
	});
}
