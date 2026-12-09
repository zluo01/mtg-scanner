import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, test } from '../harness/web.ts';

const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n2,Inferno Titan,m11,146\n';

/** Each control that opens a sheet, and the sheet it opens. */
const OPENERS: { name: string; control: (page: Page) => Locator; sheet: string }[] = [
	{
		name: 'Settings',
		control: (p) => p.locator('header').getByRole('button', { name: 'Settings' }),
		sheet: 'Settings',
	},
	{ name: 'Sort', control: (p) => p.getByRole('button', { name: /^Sort:/ }), sheet: 'Sort cards' },
	{ name: 'Filters', control: (p) => p.getByRole('button', { name: /^Filters/ }), sheet: 'Filters' },
	{
		name: 'the scan button',
		control: (p) => p.getByRole('button', { name: 'Scan a card' }),
		sheet: 'Scan cards',
	},
	{ name: 'a tile', control: (p) => p.locator('main .grid > button').first(), sheet: 'Card details' },
];

// A keyboard is used where there is one: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.keyboard.enter-space.openers at ${vp}: Enter, and Space, on Settings, Sort, Filters, the scan button and a tile each open its sheet, and Escape closes it`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		for (const opener of OPENERS) {
			const sheet = page.getByRole('dialog', { name: opener.sheet });
			for (const key of ['Enter', 'Space']) {
				await opener.control(page).focus();
				await page.keyboard.press(key);
				await expect(sheet, `${key} on ${opener.name}`).toBeVisible();
				await page.keyboard.press('Escape');
				await expect(sheet, `Escape after ${key} on ${opener.name}`).toBeHidden();
			}
		}
	});

	test(`2b.settings.open.empty-state at ${vp}: in an empty library, "Import from Moxfield" reached by Tab opens Settings on Enter, and on Space`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const button = page.locator('main').getByRole('button', { name: 'Import from Moxfield' });
		const settings = page.getByRole('dialog', { name: 'Settings' });
		for (const key of ['Enter', 'Space']) {
			await tabTo(page, button);
			await page.keyboard.press(key);
			await expect(settings, `${key} on it`).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(settings).toBeHidden();
		}
	});
}

/** Tab, as a person does, until `target` has the focus: at most once round the page's few controls. */
async function tabTo(page: Page, target: Locator): Promise<void> {
	for (let i = 0; i < 30 && !(await target.evaluate((el) => el === document.activeElement)); i++) {
		await page.keyboard.press('Tab');
	}
	await expect(target).toBeFocused();
}
