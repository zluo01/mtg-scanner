import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** A card in the library, so that the floating scan button is shown. */
const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n';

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
};

// The sheet's Close (X) exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const [name, openSheet] of Object.entries(SHEETS)) {
		test(`2b.sheets.${name}.close.x at ${vp}: the sheet's Close (X) closes it`, async ({ server, open }) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await openSheet(page);

			await press(sheet.getByRole('button', { name: 'Close' }));

			await expect(sheet).toBeHidden();
		});
	}
}
