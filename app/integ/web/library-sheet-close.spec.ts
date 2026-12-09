import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	MOUSE_VIEWPORTS,
	press,
	runClockOut,
	test,
	VIEWPORTS,
} from '../harness/web.ts';

const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Inferno Titan,m11,146
1,Black Lotus,vma,4
`;

const SHEETS = [
	{ route: 'sort', toolbar: /^Sort:/, dialog: 'Sort cards', title: 'Sort by' },
	{ route: 'filters', toolbar: /^Filters/, dialog: 'Filters', title: 'Filters' },
];

/** The library with the sheet open from its toolbar button. */
async function opened(page: Page, toolbar: RegExp, dialog: string) {
	await press(page.getByRole('button', { name: toolbar }));
	const sheet = page.getByRole('dialog', { name: dialog });
	await expect(sheet).toBeVisible();
	return sheet;
}

/*
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against the tap inside the sheet: a tap or a click on the title reaches the dialog's click handler,
 * which closes the sheet only when the target is the dialog itself (its backdrop), and, for a tap, the
 * sheet's touch handlers, which start nothing without a move. It sets no timer, frame or transition,
 * no SVG, shadow-root or endless animation, no smooth scroll and no request.
 */
/** A tap at a touch viewport, a click elsewhere, at a point of the screen. */
async function pressAt(page: Page, vp: keyof typeof VIEWPORTS, x: number, y: number) {
	if (VIEWPORTS[vp].hasTouch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

for (const { route, toolbar, dialog, title } of SHEETS) {
	// The sheet's Close, its title and the backdrop are there to press at every viewport.
	for (const vp of ALL_VIEWPORTS) {
		test(`2b.library.sheet.${route}.close-button at ${vp}: the sheet's Close closes it`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await opened(page, toolbar, dialog);
			await press(sheet.getByRole('button', { name: 'Close' }));
			await expect(sheet).toBeHidden();
		});

		test(`2b.library.sheet.${route}.backdrop at ${vp}: a press on the dimmed backdrop at (20, 20) closes the sheet`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await opened(page, toolbar, dialog);
			await pressAt(page, vp, 20, 20);
			await expect(sheet).toBeHidden();
		});

		test(`2b.library.sheet.${route}.tap-inside at ${vp}: a press on the sheet's title, inside the sheet, leaves it open`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await opened(page, toolbar, dialog);
			await sheet.evaluate((d) => {
				Object.assign(window, { sheetClosed: false });
				d.addEventListener('close', () => Object.assign(window, { sheetClosed: true }));
			});
			await page.clock.install();

			await press(sheet.getByRole('heading', { name: title, exact: true }));

			await runClockOut(page);
			expect(
				await page.evaluate(() => (window as unknown as { sheetClosed: boolean }).sheetClosed),
				'never closed',
			).toBe(false);
			await expect(sheet).toBeVisible();
		});
	}

	// A key exists where there is a keyboard: at a touch viewport a person has no Escape key.
	for (const vp of MOUSE_VIEWPORTS) {
		test(`2b.library.sheet.${route}.escape at ${vp}: Escape closes the sheet, and the toolbar opens it again`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await opened(page, toolbar, dialog);
			expect(
				await page.evaluate(() => document.activeElement?.tagName),
				'the focus not in a text field',
			).not.toBe('INPUT');
			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
			// Closed for the app too, not only on the screen: its toolbar button opens it again.
			await opened(page, toolbar, dialog);
		});
	}
}
