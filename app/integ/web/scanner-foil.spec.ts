import type { Locator } from '@playwright/test';
import { snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	choosePhotos,
	expect,
	openScanner,
	press,
	ready,
	reviewLast,
	scansDone,
	test,
} from '../harness/web.ts';

/** The foil switch in the scanner's header, read as it says: on (Foil) or off (Not foil). */
async function expectFoil(sheet: Locator, on: boolean) {
	const header = sheet.locator('div:has(> h2)');
	await expect(header.getByRole('button', { name: on ? 'Foil' : 'Not foil', exact: true })).toHaveAttribute(
		'aria-pressed',
		String(on),
	);
}

const pressFoil = (sheet: Locator, on: boolean) =>
	press(sheet.locator('div:has(> h2)').getByRole('button', { name: on ? 'Foil' : 'Not foil', exact: true }));

for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.foil.on at ${vp}: the foil switch, off, turned on reads "Foil", and a photo taken afterwards is foil: its row says Foil and its review starts as foil; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);

		await pressFoil(sheet, false);

		await expectFoil(sheet, true);
		await choosePhotos(sheet, 'single-m11-146.jpg');
		await reviewLast(sheet);
		await expect(sheet.getByRole('heading', { level: 2, name: 'Match found' })).toBeVisible();
		await expect(
			sheet.getByRole('button', { name: 'Foil', exact: true }),
			"the review's foil switch, on",
		).toHaveAttribute('aria-pressed', 'true');
		await press(sheet.getByRole('button', { name: 'Back to the list' }));
		await expect(sheet.getByRole('listitem'), 'its row').toContainText('Foil');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.foil.off at ${vp}: the foil switch, on, turned off reads "Not foil"`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await openScanner(page);
		await pressFoil(sheet, false);
		await expectFoil(sheet, true);

		await pressFoil(sheet, true);

		await expectFoil(sheet, false);
	});

	test(`2b.cards.scanner.foil.after-reopen at ${vp}: Foil turned on in the scanner stays on when the sheet is closed and opened again, and after a card is added; after a reload it reads "Not foil"`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		let sheet = await openScanner(page);
		await pressFoil(sheet, false);

		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		sheet = await openScanner(page);
		await expectFoil(sheet, true);

		await choosePhotos(sheet, 'single-m11-146.jpg');
		await reviewLast(sheet);
		await press(sheet.getByRole('button', { name: 'Add', exact: true }));
		await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
		await expectFoil(sheet, true);

		await page.reload();
		await ready(page);
		sheet = await openScanner(page);
		await expectFoil(sheet, false);
	});

	test(`2b.cards.scans.foil-per-photo at ${vp}: the foil switch applies to the photos taken while it is on: of a photo taken with it off and one with it on, only the second's row says Foil, and stays so once it is turned off again; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg');
		await pressFoil(sheet, false);
		await choosePhotos(sheet, 'single-zen-21.jpg');
		await pressFoil(sheet, true);
		await scansDone(sheet, 2);

		await press(sheet.getByRole('button', { name: 'Review 2' }));

		const rows = sheet.getByRole('listitem');
		await expect(rows.nth(1), 'the second, taken with Foil on').toContainText('Foil');
		await expect(rows.nth(0), 'the first, taken with it off').not.toContainText('Foil');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
