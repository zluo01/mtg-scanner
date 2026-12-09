import type { Page } from '@playwright/test';
import { importCards, indexOf } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test, VIEWPORTS } from '../harness/web.ts';

/** Seventy-two cards of Zendikar from the index, so that the page scrolls at every viewport. */
async function zendikar(): Promise<string> {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 72);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	return `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n`;
}

/** Where the page behind is: its scroll position and the grid's box on the screen. */
const behind = (page: Page) =>
	page.evaluate(() => ({
		scrollY,
		grid: document.querySelector('main .grid')!.getBoundingClientRect().toJSON(),
	}));

/*
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against this action: the toolbar button opens the sheet with `showModal()`, which moves the focus to
 * its Close in the top layer; its opening animation is removed under the reduced motion the harness
 * emulates, and the root's lock is a style. It sets no timer, frame or transition, no SVG, shadow-root
 * or endless animation, no smooth scroll and no request.
 */
const SHEETS = [
	{ route: 'sort', toolbar: /^Sort:/, dialog: 'Sort cards' },
	{ route: 'filters', toolbar: /^Filters/, dialog: 'Filters' },
];

// The toolbar's two buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const { route, toolbar, dialog } of SHEETS) {
		test(`2b.library.sheet.${route}.open at ${vp}: the sheet opens, a bottom sheet below 640 px and a centred modal from 640 px, and the page behind stays still and locked`, async ({
			server,
			open,
		}) => {
			await importCards(server, await zendikar());
			const page = await open(server, vp);
			// The state of the route: the library scrolled to 400 px (200 px at 4K).
			const y = vp === '4k' ? 200 : 400;
			await page.evaluate((y) => window.scrollTo(0, y), y);
			const before = await behind(page);
			// The page's position at every scroll from here on (the scroll to y may still report one).
			await page.evaluate(() => {
				const scrolls: number[] = [];
				Object.assign(window, { scrolls });
				window.addEventListener('scroll', () => scrolls.push(scrollY));
			});
			await page.clock.install();

			await press(page.getByRole('button', { name: toolbar }));

			const sheet = page.getByRole('dialog', { name: dialog });
			await expect(sheet).toBeVisible();
			await runClockOut(page);
			await expect(sheet, 'still open').toBeVisible();
			expect(await behind(page), 'the page behind where it was').toEqual(before);
			const scrolls = await page.evaluate(() => (window as unknown as { scrolls: number[] }).scrolls);
			expect(
				scrolls.filter((at) => at !== y),
				'and never anywhere else on the way',
			).toEqual([]);
			const seen = await sheet.evaluate((d) => {
				const r = d.getBoundingClientRect();
				// The page lays out in the root's box (a desktop keeps a scrollbar gutter).
				const laidOut = document.documentElement.getBoundingClientRect().width;
				return {
					bottom: r.bottom,
					space: { above: r.top, below: innerHeight - r.bottom, left: r.left, right: laidOut - r.right },
					root: getComputedStyle(document.documentElement).overflow,
				};
			});
			const { width, height } = VIEWPORTS[vp].viewport;
			if (width < 640) {
				expect(seen.bottom, 'a bottom sheet: on the bottom edge').toBe(height);
			} else {
				const { above, below, left, right } = seen.space;
				expect([above, left], 'a centred modal: as much space above as below, left as right').toEqual([
					below,
					right,
				]);
			}
			// Phase 5: the root is `overflow: hidden` while a sheet is open, so the page behind cannot scroll.
			expect(seen.root, 'the page behind locked').toBe('hidden');
		});
	}
}
