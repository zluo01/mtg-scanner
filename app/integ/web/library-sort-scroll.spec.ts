import type { Page } from '@playwright/test';
import { importCards, indexOf } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

/** Seventy-two cards of Zendikar from the index, enough for every viewport to scroll well past 800 px. */
async function zendikar(): Promise<string> {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 72);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	return `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n`;
}

/** The names on the grid's tiles, in grid order. */
const names = (page: Page) => page.locator('main .grid > button > p:first-of-type').allTextContents();

/*
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against this action: opening the sort sheet (its opening animation is removed under the reduced
 * motion the harness emulates) and choosing Name, which rewrites the address with `replaceState`,
 * reorders the grid in place and closes the sheet. It sets no timer, frame or transition, no SVG,
 * shadow-root or endless animation, no smooth scroll and no request; the tiles' art may still load,
 * into frames of a fixed size.
 */
// The sort sheet's options exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.sort.while-scrolled at ${vp}: choosing Name with the library scrolled to 800 px reorders the grid and leaves the page at 800 px`, async ({
		server,
		open,
	}) => {
		await importCards(server, await zendikar());
		const page = await open(server, vp);
		const before = await names(page);
		await page.evaluate(() => window.scrollTo(0, 800));
		expect(await page.evaluate(() => scrollY), 'the library scrolled to 800 px').toBe(800);
		// The page's position at every scroll from here on (the scroll to 800 px may still report one).
		await page.evaluate(() => {
			const scrolls: number[] = [];
			Object.assign(window, { scrolls });
			window.addEventListener('scroll', () => scrolls.push(scrollY));
		});
		await page.clock.install();

		await press(page.getByRole('button', { name: /^Sort:/ }));
		await press(
			page.getByRole('dialog', { name: 'Sort cards' }).getByRole('button', { name: 'Name', exact: true }),
		);

		await expect(page.getByRole('button', { name: /^Sort:/ })).toHaveText('Name');
		await expect.poll(() => names(page), 'the grid reordered').not.toEqual(before);
		await runClockOut(page);
		expect(await page.evaluate(() => scrollY), 'the page where it was').toBe(800);
		const scrolls = await page.evaluate(() => (window as unknown as { scrolls: number[] }).scrolls);
		expect(
			scrolls.filter((y) => y !== 800),
			'and never anywhere else on the way',
		).toEqual([]);
	});
}
