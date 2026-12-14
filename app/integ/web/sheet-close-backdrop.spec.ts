import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, viewportOf } from '../harness/web.ts';

/** Inferno Titan in the library: a tile to open, and the floating scan button shown. */
const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n';

/** The scanner, opened by the floating scan button, at its first view. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('button', { name: 'Choose photos' })).toBeVisible();
	return sheet;
}

/** Each sheet of the routes, opened as a person opens it. */
const SHEETS: Record<string, (page: Page) => Promise<Locator>> = {
	Scanner: scanner,
	Settings: async (page) => {
		await press(page.locator('header').getByRole('button', { name: 'Settings' }));
		const sheet = page.getByRole('dialog', { name: 'Settings' });
		await expect(sheet.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
		return sheet;
	},
	ChangePrinting: async (page) => {
		await press(page.locator('main').getByRole('button', { name: 'Inferno Titan', exact: true }));
		const sheet = page.getByRole('dialog', { name: 'Card details' });
		await press(sheet.getByRole('button', { name: 'Wrong card?' }));
		await expect(sheet.getByRole('heading', { name: 'Change printing' })).toBeVisible();
		return sheet;
	},
};

/** A tap at a touch viewport, a click elsewhere, at a point of the screen. */
async function pressAt(page: Page, x: number, y: number) {
	if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

// The dimmed backdrop is there to press at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const [name, openSheet] of Object.entries(SHEETS)) {
		test(`2b.sheets.${name}.close.backdrop at ${vp}: a press on the dimmed backdrop at (12, 12) closes the sheet`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await openSheet(page);
			const box = (await sheet.boundingBox())!;
			expect(box.x > 12 || box.y > 12, '(12, 12) lies outside the sheet').toBe(true);

			await pressAt(page, 12, 12);

			await expect(sheet).toBeHidden();
		});
	}
}
