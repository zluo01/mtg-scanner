import type { CDPSession, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, test, VIEWPORTS, viewportOf } from '../harness/web.ts';

/** Ten sets, so that the filter sheet has its "Find a set" box (past six entries). */
const TEN_SETS = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
1,Azusa's Many Journeys,neo,172
1,Wings of Aesthir,me2,199
1,Lightning Bolt,2ed,162
1,Karn Scion of Urza,dom,1
1,Karn the Great Creator,war,1
1,Acclaimed Contender,eld,1
1,Alseid of Life's Bounty,thb,1
1,Adaptive Shimmerer,iko,1
1,Axgard Braggart,khm,1
`;

const FIELD = 'dialog[open] input[placeholder="Find a set"]';

/** The visual viewport, and the sheet, its scroll position, the field and the fit the app may set on the sheet. */
const state = (page: Page) =>
	page.evaluate((sel) => {
		const vv = window.visualViewport!;
		const d = document.querySelector<HTMLElement>('dialog[open]')!;
		const field = d.querySelector(sel.replace('dialog[open] ', ''))!;
		let area = field.parentElement!;
		while (getComputedStyle(area).overflowY !== 'auto') area = area.parentElement!;
		const box = (el: Element) => {
			const r = el.getBoundingClientRect();
			return [r.left, r.top, r.right, r.bottom];
		};
		return {
			view: { scale: vv.scale, left: vv.offsetLeft, top: vv.offsetTop },
			fixed: { sheet: box(d), scrollTop: area.scrollTop, field: box(field) },
			fit: [d.style.top, d.style.getPropertyValue('--sheet-visible')],
		};
	}, FIELD);

/**
 * Wait for the view to be at `scale` (the browser reports a pinch to 2 as 1.999999...), its offsets within
 * 1 px of `left` and `top` (the gesture's own jitter).
 */
async function viewAt(page: Page, scale: number, left: number, top: number) {
	await expect
		.poll(async () => {
			const { view } = await state(page);
			const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by;
			return near(view.scale, scale, 0.001) && near(view.left, left, 1) && near(view.top, top, 1);
		}, `the view at scale ${scale}, from (${left}, ${top})`)
		.toBe(true);
}

const pinch = (cdp: CDPSession, x: number, y: number, scaleFactor: number) =>
	cdp.send('Input.synthesizePinchGesture', {
		x,
		y,
		scaleFactor,
		relativeSpeed: 600,
		gestureSourceType: 'mouse',
	});

// A pinch on a centred sheet: every viewport from 640 px, where the sheet is a centred modal.
for (const vp of ['tablet', '1080p', '2k', '4k'] as const) {
	test(`2b.vv.pinch.centred-sheet at ${vp}: a pinch to twice the size, a pan and a pinch back, with "Find a set" focused, move neither the centred filter sheet, nor its scroll position, nor the field, and leave the view where the gestures put it`, async ({
		server,
		open,
	}) => {
		await importCards(server, TEN_SETS);
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: /^Filters/ }));
		await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();
		// The field just come wholly into sight at the bottom of the sheet's scrolling area, then tapped.
		await page.evaluate((sel) => {
			const field = document.querySelector(sel)!;
			let area = field.parentElement!;
			while (getComputedStyle(area).overflowY !== 'auto') area = area.parentElement!;
			area.scrollTop += Math.max(
				0,
				Math.ceil(field.getBoundingClientRect().bottom - area.getBoundingClientRect().bottom),
			);
		}, FIELD);
		const box = (await page.locator(FIELD).boundingBox())!;
		if (VIEWPORTS[vp].hasTouch) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
		else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await expect(page.locator(FIELD)).toBeFocused();
		const before = await state(page);

		// Aimed at the page's corner on the tablet, at the sheet's title elsewhere (B7, step 10). A pinch
		// keeps the point under the fingers where it is, so at twice the size the view starts at half of it.
		const title = (await page.locator('dialog[open] h2').boundingBox())!;
		const aim =
			viewportOf(page) === 'tablet'
				? { x: 100, y: 150 }
				: { x: Math.round(title.x + 100), y: Math.round(title.y + 10) };
		const cdp = await page.context().newCDPSession(page);
		await pinch(cdp, aim.x, aim.y, 2);
		await viewAt(page, 2, aim.x / 2, aim.y / 2);
		const zoomed = await state(page);
		expect(zoomed.fixed, 'zoomed: nothing moved').toEqual(before.fixed);
		expect(zoomed.fit, 'zoomed: no fit set on the sheet').toEqual(['', '']);

		// A wheel pan at the left edge, halfway down the zoomed view: 150 px down, then back up.
		const half = Math.round((await page.evaluate(() => window.visualViewport!.height)) / 2);
		for (const dy of [-150, 150]) {
			const from = (await state(page)).view;
			await cdp.send('Input.synthesizeScrollGesture', {
				x: 12,
				y: half,
				yDistance: dy,
				speed: 600,
				gestureSourceType: 'mouse',
			});
			await viewAt(page, 2, from.left, from.top - dy);
			const panned = await state(page);
			expect(panned.fixed, `panned ${-dy}: nothing moved`).toEqual(before.fixed);
			expect(panned.fit, `panned ${-dy}: no fit set on the sheet`).toEqual(['', '']);
		}

		await pinch(cdp, 100, 100, 0.5);
		await viewAt(page, 1, 0, 0);
		expect((await state(page)).fixed, 'zoomed out: nothing moved').toEqual(before.fixed);
		await cdp.detach();
	});
}
