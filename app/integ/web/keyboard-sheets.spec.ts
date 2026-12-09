import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, test } from '../harness/web.ts';

const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n2,Inferno Titan,m11,146\n';

/** Each sheet, opened from the keyboard by its control. */
const SHEETS: { sheet: string; control: (page: Page) => Locator }[] = [
	{ sheet: 'Settings', control: (p) => p.locator('header').getByRole('button', { name: 'Settings' }) },
	{ sheet: 'Sort cards', control: (p) => p.getByRole('button', { name: /^Sort:/ }) },
	{ sheet: 'Filters', control: (p) => p.getByRole('button', { name: /^Filters/ }) },
	{ sheet: 'Scan cards', control: (p) => p.getByRole('button', { name: 'Scan a card' }) },
	{ sheet: 'Card details', control: (p) => p.locator('main .grid > button').first() },
];

/** Where the focus is: in the open sheet, on the page behind it, or out of the page (the browser's own controls). */
const focusIsIn = (page: Page) =>
	page.evaluate(() => {
		const at = document.activeElement;
		if (!at || at === document.body) return 'out of the page';
		return at.closest('dialog[open]') ? 'the sheet' : `the page behind: ${at.outerHTML.slice(0, 80)}`;
	});

// A keyboard is used where there is one: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.keyboard.tab-order.sheets at ${vp}: in each open sheet, Tab after Tab, round past its last control, never takes the focus to the page behind`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		for (const { sheet: name, control } of SHEETS) {
			await control(page).focus();
			await page.keyboard.press('Enter');
			const sheet = page.getByRole('dialog', { name });
			await expect(sheet).toBeVisible();
			// Every control the sheet shows that can take the focus, and two more presses to go round.
			const controls = await sheet.evaluate(
				(d) =>
					[...d.querySelectorAll<HTMLElement>('button, a[href], input, [tabindex]')].filter(
						(el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0,
					).length,
			);
			const seen: string[] = [];
			for (let i = 0; i < controls + 2; i++) {
				await page.keyboard.press('Tab');
				seen.push(await focusIsIn(page));
			}
			expect(
				seen.filter((where) => where.startsWith('the page behind')),
				`${name}: never behind it`,
			).toEqual([]);
			expect(seen.at(-1), `${name}: back in the sheet`).toBe('the sheet');
			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
		}
	});
}
