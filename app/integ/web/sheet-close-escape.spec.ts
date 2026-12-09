import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, press, test } from '../harness/web.ts';

/** A card in the library, so that the floating scan button is shown. */
const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n';

/** The scanner, opened by the floating scan button, at its pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('button', { name: 'Choose a photo' })).toBeVisible();
	return sheet;
}

/** Settings, opened by the gear. */
async function settings(page: Page): Promise<Locator> {
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const sheet = page.getByRole('dialog', { name: 'Settings' });
	await expect(sheet.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
	return sheet;
}

/** Each sheet of the routes, opened as a person opens it, and the control that opens its sheet again. */
const SHEETS: Record<
	string,
	{ open: (page: Page) => Promise<Locator>; again: (page: Page) => Promise<Locator> }
> = {
	Scanner: { open: scanner, again: scanner },
	Settings: { open: settings, again: settings },
};

// A key exists where a keyboard does: at a touch viewport a person has no Escape key.
for (const vp of MOUSE_VIEWPORTS) {
	for (const [name, { open: openSheet, again }] of Object.entries(SHEETS)) {
		test(`2b.sheets.${name}.close.escape at ${vp}: Escape closes the sheet, as the native dialog's cancel, and the sheet opens again`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await openSheet(page);

			await page.keyboard.press('Escape');

			await expect(sheet).toBeHidden();
			// Closed for the app too, not only by the browser: the control that opened it opens it again.
			await again(page);
		});
	}
}
