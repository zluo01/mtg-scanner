import type { Locator, Page } from '@playwright/test';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// `chooser.cancel` looks for something that must not happen after a picker is dismissed (the sheet
// closing). It takes the page's clock before the event and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks. What the event sets going: the
// dialog's own cancel handler, which ignores a cancel that is not the dialog's (Dialog.tsx onCancel); no
// timer, no animation. None of it is on the README's list of what a turn does not wait for.

/** The scanner, opened by its button (the empty library's), at the pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.locator('main').getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return sheet;
}

// The scanner's controls exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.open.empty-state at ${vp}: the empty library's Scan a card opens the scanner with one action, "Choose a photo", the foil switch in its header, and one file input that accepts JPEG, PNG and WebP`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);

		const sheet = await scanner(page);

		// The foil switch: the one control that is pressed or not, in whichever state.
		const header = sheet.locator('div:has(> h2)');
		await expect(header.locator('button[aria-pressed]'), 'the foil switch, in the header').toBeVisible();
		const buttons = await sheet
			.getByRole('button')
			.evaluateAll((all) =>
				all.map((b) =>
					b.hasAttribute('aria-pressed')
						? 'the foil switch'
						: (b.getAttribute('aria-label') ?? b.textContent?.trim()),
				),
			);
		expect(buttons, "the header's Close and foil switch, and one action").toEqual([
			'Close',
			'the foil switch',
			'Choose a photo',
		]);
		const inputs = sheet.locator('input[type=file]');
		await expect(inputs).toHaveCount(1);
		await expect(inputs).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
	});

	test(`2b.cards.scanner.chooser at ${vp}: Choose a photo opens the system's file picker, for the scanner's photo input`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await scanner(page);
		const opened = page.waitForEvent('filechooser');

		await press(sheet.getByRole('button', { name: 'Choose a photo' }));

		const picker = await opened;
		expect(
			await picker
				.element()
				.evaluate((input: Node) => [
					(input as Element).closest('dialog')?.getAttribute('aria-label'),
					(input as Element).getAttribute('accept'),
				]),
			"the scanner's input, for photos",
		).toEqual(['Scan cards', 'image/jpeg,image/png,image/webp']);
	});

	test(`2b.cards.scanner.chooser.cancel at ${vp}: a file picker dismissed (its input's bubbling cancel) leaves the scanner open at the pick step`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await scanner(page);
		const opened = page.waitForEvent('filechooser');
		await press(sheet.getByRole('button', { name: 'Choose a photo' }));
		await opened;
		// The page's timers in the test's hands: the sheet must still be open after the bound.
		await page.clock.install();

		// Headless Chromium has no picker to dismiss: the input's own event, as a dismissed picker fires it.
		await sheet.locator('input[type=file]').dispatchEvent('cancel');

		await runClockOut(page);
		await expect(sheet, 'still open').toBeVisible();
		await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Scan');
	});
}
