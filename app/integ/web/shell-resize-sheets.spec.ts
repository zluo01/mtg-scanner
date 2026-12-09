import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, press, runClockOut, test, VIEWPORTS } from '../harness/web.ts';

// `filters-chip-focused` looks for something that must not happen after the resize (the body taken back to
// the focused chip). It takes the page's clock before the resize and runs it out (runClockOut, README.md,
// "Where the expectation is that something does not happen") before it looks. What the resize sets going:
// the visual viewport's resize handler (Dialog.tsx: it fits the sheet, and brings only a search field
// into sight, with no smooth scroll: no style asks for one), the sheet's layout at the new size and the
// transitions of the sheet's own elements. None of it is on the README's list of what a turn does
// not wait for.

/** Ten sets and eleven artists: the filter sheet has both lists, long enough to need its body to scroll. */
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

/** The route's sweep: from 1280 down to 380, up to 1920 and back to 400, across 640 both ways. */
const WIDTHS = [1280, 1024, 640, 639, 400, 380, 639, 640, 1024, 1920, 400];

async function resize(page: Page, width: number, height: number) {
	await page.setViewportSize({ width, height });
	await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
	await page.evaluate(
		() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
	);
}

/**
 * What is wrong with the open sheet's place (Phase 6, category 4, Breakpoints and Sheets): below 640 px a
 * bottom sheet on the bottom edge across the page, from 640 px a centred modal; inside the viewport; its
 * footer, if it has one, inside it; and its content either fits or lies in a region that scrolls.
 */
const misplaced = (sheet: Locator) =>
	sheet.evaluate((d) => {
		const r = d.getBoundingClientRect();
		// The page lays out in the root's box, which keeps a scrollbar gutter; a bottom sheet spans the window.
		const page = document.documentElement.getBoundingClientRect().width;
		const wrong: string[] = [];
		if (innerWidth < 640) {
			if (r.left !== 0 || r.right !== innerWidth || r.bottom !== innerHeight)
				wrong.push(`not a bottom sheet: ${r.left}-${r.right} x ${r.top}-${r.bottom}`);
		} else if (Math.abs(r.top - (innerHeight - r.bottom)) > 1 || Math.abs(r.left - (page - r.right)) > 1) {
			wrong.push(`not centred: ${r.left}-${r.right} x ${r.top}-${r.bottom}`);
		}
		if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth)
			wrong.push('outside the viewport');
		const footer = d.querySelector('.sheet-panel > .border-t');
		if (footer) {
			// Less than 1 px outside does not count: the panel's cap and the sheet's 92dvh round apart.
			const f = footer.getBoundingClientRect();
			if (f.top < r.top - 1 || f.bottom > r.bottom + 1 || f.height === 0)
				wrong.push(`the footer not in sight: ${f.top}-${f.bottom} in ${r.top}-${r.bottom}`);
		}
		// The panel clips: whatever does not fit must be inside a region of it that scrolls. Neither the panel nor
		// any box in it that clips (its body, when the sheet is too short for it, included) holds more than it
		// shows; a box that scrolls may. A box of a pixel or less shows nothing to anyone (the text kept for
		// screen readers only), so it is not counted.
		const panel = d.querySelector('.sheet-panel')!;
		if (panel.scrollHeight > panel.clientHeight + 1) wrong.push('content cut off by the sheet');
		for (const box of panel.querySelectorAll('*')) {
			if (box.clientWidth <= 1 || box.clientHeight <= 1) continue;
			const clips = ['hidden', 'clip'].includes(getComputedStyle(box).overflowY);
			if (clips && box.scrollHeight > box.clientHeight + 1)
				wrong.push(
					`content cut off in a box that does not scroll: ${box.tagName.toLowerCase()}.${box.className}`,
				);
		}
		return wrong;
	});

/** Each sheet the route names, and how a person opens it. */
const SHEETS: { route: string; dialog: string; opener: (page: Page) => Locator }[] = [
	{ route: 'Settings', dialog: 'Settings', opener: (p) => p.getByRole('button', { name: 'Settings' }) },
	{ route: 'Filters', dialog: 'Filters', opener: (p) => p.getByRole('button', { name: /^Filters/ }) },
	{ route: 'Sort', dialog: 'Sort cards', opener: (p) => p.getByRole('button', { name: /^Sort:/ }) },
	{ route: 'Scanner', dialog: 'Scan cards', opener: (p) => p.getByRole('button', { name: 'Scan a card' }) },
	{
		route: 'CardDetail',
		dialog: 'Card details',
		opener: (p) => p.locator('main').getByRole('button', { name: 'Inferno Titan', exact: true }),
	},
];

// A window is resized only where there is one to resize: the three viewports with a mouse.
for (const vp of MOUSE_VIEWPORTS) {
	const { height } = VIEWPORTS[vp].viewport;

	for (const s of SHEETS) {
		test(`2b.window.resize.with-${s.route}-open at ${vp}: kept open while the window goes from 1280 to 380 px, up to 1920 and back to 400, the sheet is a bottom sheet below 640 px and a centred modal from 640 px at every width, inside the viewport, its footer in sight and its content fitting or scrolling`, async ({
			server,
			open,
		}) => {
			await importCards(server, ELEVEN);
			const page = await open(server, vp);
			await resize(page, 1280, height);
			await press(s.opener(page));
			const sheet = page.getByRole('dialog', { name: s.dialog });
			await expect(sheet).toBeVisible();
			for (const width of WIDTHS) {
				await resize(page, width, height);
				await expect(sheet, `at ${width} px: still open`).toBeVisible();
				expect(await misplaced(sheet), `at ${width} px`).toEqual([]);
			}
		});
	}

	test(`2b.window.resize.filters-chip-focused at ${vp}: with a chip just pressed in the filter sheet (it keeps the focus) and the sheet's body scrolled to its end, a resize of the window and back leaves the body where it was scrolled`, async ({
		server,
		open,
	}) => {
		await importCards(server, ELEVEN);
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: /^Filters/ }));
		const filters = page.getByRole('dialog', { name: 'Filters' });
		const white = filters.getByRole('button', { name: 'White' });
		// Pressed twice: it keeps the focus, and no filter stays set.
		await press(white);
		await press(white);
		await expect(white).toBeFocused();
		const body = filters.locator('.sheet-panel > .overflow-y-auto');
		const end = await body.evaluate((el) => {
			el.scrollTop = el.scrollHeight;
			return el.scrollTop;
		});
		expect(end, 'the body scrolls').toBeGreaterThan(0);

		// The page's frames are the clock's from here, so each size is waited for by the width alone.
		await page.clock.install();
		for (const size of [{ width: 1600, height: 900 }, VIEWPORTS[vp].viewport]) {
			await page.setViewportSize(size);
			await expect.poll(() => page.evaluate(() => innerWidth)).toBe(size.width);
		}
		await runClockOut(page);

		expect(await body.evaluate((el) => el.scrollTop), 'not taken back to the chip').toBe(end);
		await expect(white).toBeFocused();
	});
}
