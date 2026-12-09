import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, test } from '../harness/web.ts';

/** Eight sets, so that the filter sheet's set list has its find box (past six). */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Frost Titan,m11,55
1,Black Lotus,vma,4
1,Little Girl,unh,16
1,"Kozilek, Butcher of Truth",roe,6
1,Abu Ja'far,arn,1
1,Hamletback Goliath,m13,136
1,Force of Will,mp2,14
`;

/**
 * The on-screen keyboard, simulated as in Phase 5: the visual viewport reported `height` px tall from
 * the top of the page, and its resize event; `null` takes the keyboard away again.
 */
const keyboard = (page: Page, height: number | null) =>
	page.evaluate((height) => {
		const vv = window.visualViewport!;
		if (height === null) {
			delete (vv as unknown as Record<string, unknown>).height;
			delete (vv as unknown as Record<string, unknown>).offsetTop;
		} else {
			Object.defineProperty(vv, 'height', { configurable: true, get: () => height });
			Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
		}
		vv.dispatchEvent(new Event('resize'));
	}, height);

const box = (page: Page) =>
	page.evaluate(() => {
		const r = document.querySelector('dialog[open]')!.getBoundingClientRect();
		return { top: r.top, bottom: r.bottom, height: r.height };
	});

// The route is the phone's: a bottom sheet with a text field and the on-screen keyboard.
test(`2b.library.viewport.keyboard-up at phone: with the keyboard up the filter sheet sits on the bottom of the visible area, at most 92 % of its height; it is restored when the keyboard goes, and the fit is cleared when the sheet closes`, async ({
	server,
	open,
}) => {
	await importCards(server, LIBRARY);
	const page = await open(server, 'phone');
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	const find = sheet.getByPlaceholder('Find a set');
	await press(find);
	await find.fill('zen');
	await expect(find).toBeFocused();
	const before = await box(page);
	expect(before.bottom, 'on the bottom edge').toBe(956);

	await keyboard(page, 560);
	await expect.poll(async () => (await box(page)).bottom, 'on the bottom of the visible 560 px').toBe(560);
	expect((await box(page)).height, 'at most 92 % of the visible height').toBeLessThanOrEqual(0.92 * 560);

	await keyboard(page, null);
	await expect.poll(() => box(page), 'restored when the keyboard goes').toEqual(before);

	await keyboard(page, 560);
	await expect.poll(async () => (await box(page)).bottom).toBe(560);
	await press(sheet.getByRole('button', { name: 'Close' }));
	await expect(sheet).toBeHidden();
	// Phase 5: the fit is an inline `bottom` and a `--sheet-max`, applied while a bottom sheet is open
	// and cleared otherwise.
	const left = await page
		.locator('dialog.sheet[aria-label="Filters"]')
		.evaluate((d: HTMLElement) => [d.style.bottom, d.style.getPropertyValue('--sheet-max')]);
	expect(left, 'cleared when the sheet closes').toEqual(['', '']);
});
