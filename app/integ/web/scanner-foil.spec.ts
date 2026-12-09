import type { Locator, Page } from '@playwright/test';
import { photo, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

/** The scanner, opened by its button, at the pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return sheet;
}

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

// The scanner's foil switch exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.foil.on at ${vp}: the foil switch, off, turned on reads "Foil", and a scan reviewed afterwards starts as foil; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);

		await pressFoil(sheet, false);

		await expectFoil(sheet, true);
		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await expect(sheet.getByRole('heading', { level: 2, name: 'Match found' })).toBeVisible();
		await expect(
			sheet.getByRole('button', { name: 'Foil', exact: true }),
			"the review's foil switch, on",
		).toHaveAttribute('aria-pressed', 'true');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.foil.off at ${vp}: the foil switch, on, turned off reads "Not foil"`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await scanner(page);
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
		let sheet = await scanner(page);
		await pressFoil(sheet, false);

		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		sheet = await scanner(page);
		await expectFoil(sheet, true);

		// A card added: the scanner back at the pick step.
		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await press(sheet.getByRole('button', { name: 'Add', exact: true }));
		await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
		await expectFoil(sheet, true);

		await page.reload();
		await ready(page);
		sheet = await scanner(page);
		await expectFoil(sheet, false);
	});
}
