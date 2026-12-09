import type { Page } from '@playwright/test';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, type Viewport } from '../harness/web.ts';

/**
 * The on-screen keyboard, simulated as in Phase 5: the visual viewport reported `height` px tall from
 * `offsetTop`, and its resize event; `null` takes it away. Returns after two frames.
 */
const visualViewport = (page: Page, height: number | null, offsetTop = 0) =>
	page.evaluate(
		([h, o]) => {
			const vv = window.visualViewport!;
			if (h === null) {
				delete (vv as unknown as Record<string, unknown>).height;
				delete (vv as unknown as Record<string, unknown>).offsetTop;
			} else {
				Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
				Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => o });
			}
			vv.dispatchEvent(new Event('resize'));
			return new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
		},
		[height, offsetTop] as const,
	);

/** A sheet's box on the screen. */
const sheet = (page: Page, label: string) =>
	page.locator(`dialog.sheet[aria-label="${label}"]`).evaluate((d: HTMLElement) => {
		const r = d.getBoundingClientRect();
		return { top: r.top, bottom: r.bottom };
	});

/** The visible height with the keyboard up: 58.6 % of the screen, Phase 5's phone ratio (560 px of 956). */
const keyboardUp = (vp: Viewport) => Math.round(VIEWPORTS[vp].viewport.height * 0.586);

// These routes are the phone's: a bottom sheet and the on-screen keyboard (956 px tall, 560 px left visible).
test(`2b.vv.settings.keyboard-up at phone: Settings, a bottom sheet with no text field, takes the same fit when the visible area shrinks to 560 px: on its bottom, at most 92 % of it; back on the edge when it grows again`, async ({
	server,
	open,
}) => {
	const page = await open(server, 'phone');
	await press(page.getByRole('button', { name: 'Settings' }));
	await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
	const before = await sheet(page, 'Settings');
	expect(before.bottom, 'on the bottom edge').toBe(956);

	await visualViewport(page, 560);
	const up = await sheet(page, 'Settings');
	expect(up.bottom, 'on the bottom of the visible area').toBe(560);
	expect(up.bottom - up.top, 'at most 92 % of it').toBeLessThanOrEqual(0.92 * 560);

	await visualViewport(page, null);
	expect((await sheet(page, 'Settings')).bottom, 'back on the edge').toBe(956);
});

/**
 * What is wrong with an open sheet's place in the visible band `top`..`bottom` (less than 1 px does not
 * count): below 640 px a bottom sheet on the band's bottom and at most 92 % of it, from 640 px a centred
 * sheet inside the band and centred in it (decision 19).
 */
function offBand(vp: Viewport, box: { top: number; bottom: number }, top: number, bottom: number) {
	const wrong: string[] = [];
	if (VIEWPORTS[vp].viewport.width < 640) {
		if (box.bottom !== bottom) wrong.push(`not on the bottom of the visible area: ${box.bottom}`);
		if (box.bottom - box.top > 0.92 * (bottom - top))
			wrong.push(`more than 92 % of it: ${box.top}-${box.bottom}`);
	} else {
		if (box.top < top - 1 || box.bottom > bottom + 1) wrong.push(`not inside it: ${box.top}-${box.bottom}`);
		if (Math.abs(box.top - top - (bottom - box.bottom)) > 1)
			wrong.push(`not centred in it: ${box.top}-${box.bottom}`);
	}
	return wrong;
}

// The keyboard comes up wherever a sheet has a text field: at every viewport. Below 640 px the filter sheet
// is a bottom sheet, from 640 px a centred one.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.vv.reopen-keyboard-up at ${vp}: with the keyboard up and the page panned, the filter sheet closed and opened again takes the fit at once: a bottom sheet on the bottom of the visible area, a centred one centred in it`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: /^Filters/ }));
		const filters = page.getByRole('dialog', { name: 'Filters' });
		await expect(filters).toBeVisible();
		// The keyboard up with the page panned 150 px: the visible area from 150 to 150 + its height.
		const h = keyboardUp(vp);
		await visualViewport(page, h, 150);
		expect(offBand(vp, await sheet(page, 'Filters'), 150, 150 + h), 'fitted with the keyboard up').toEqual(
			[],
		);

		await press(filters.getByRole('button', { name: 'Close' }));
		await expect(filters).toBeHidden();

		await press(page.getByRole('button', { name: /^Filters/ }));
		await expect(filters).toBeVisible();
		expect(
			offBand(vp, await sheet(page, 'Filters'), 150, 150 + h),
			'opened again: fitted to the visible area, with no new event',
		).toEqual([]);
	});
}
