import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, TOUCH_VIEWPORTS, test, VIEWPORTS, viewportOf } from '../harness/web.ts';

/** Open a sheet by a tap on its control, then close it by a tap on its Close; the sheet is returned open. */
async function opens(opener: Locator, sheet: string): Promise<Locator> {
	await press(opener);
	const dialog = opener.page().getByRole('dialog', { name: sheet });
	await expect(dialog, `${sheet} opened by a tap`).toBeVisible();
	return dialog;
}

async function closes(dialog: Locator) {
	await press(dialog.getByRole('button', { name: 'Close' }));
	await expect(dialog, 'closed by a tap on Close').toBeHidden();
}

/** A tap on `link`, and the download it starts. */
async function downloads(page: Page, link: Locator): Promise<void> {
	const download = page.waitForEvent('download');
	await press(link);
	await download;
}

// Taps exist where touch does: the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.touch.tap-controls at ${vp}: the header's icons, Sort, Filters, the scan button, a tile, each sheet's Close, and Settings' segments, export links, file button and mode each act on a tap`, async ({
		server,
		open,
	}) => {
		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n1,Inferno Titan,m11,146\n',
		);
		const page = await open(server, vp);

		// The header: the search icon, shown below 640 px, opens the search field; the photo switch; Settings.
		if (VIEWPORTS[viewportOf(page)].viewport.width < 640) {
			await press(page.getByRole('button', { name: 'Search', exact: true }));
			await expect(
				page.getByPlaceholder('Search names and sets'),
				'the search opened by a tap',
			).toBeVisible();
			await press(page.getByRole('button', { name: 'Cancel' }));
			await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
		}
		await press(page.getByRole('button', { name: /^Showing card art/ }));
		await expect(
			page.getByRole('button', { name: /^Showing your photos/ }),
			'the photo switch',
		).toHaveAttribute('aria-pressed', 'true');

		const settings = await opens(page.getByRole('button', { name: 'Settings' }), 'Settings');
		const appearance = settings.getByRole('group', { name: 'Appearance' });
		await press(appearance.getByRole('button', { name: 'Light' }));
		await expect(appearance.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
		expect(await page.evaluate(() => document.documentElement.dataset.theme), 'Light applied').toBe('light');
		await press(appearance.getByRole('button', { name: 'System' }));
		await expect(appearance.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
		await downloads(page, settings.getByRole('link', { name: 'Moxfield CSV' }));
		await downloads(page, settings.getByRole('link', { name: 'Full CSV' }));
		const mode = settings.getByRole('group', { name: 'Existing cards' });
		await press(mode.getByRole('button', { name: 'Add its copies' }));
		await expect(mode.getByRole('button', { name: 'Add its copies' })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		const chooser = page.waitForEvent('filechooser');
		await press(settings.getByRole('button', { name: 'Choose CSV file' }));
		await chooser;
		await closes(settings);

		await closes(await opens(page.getByRole('button', { name: /^Sort:/ }), 'Sort cards'));
		await closes(await opens(page.getByRole('button', { name: /^Filters/ }), 'Filters'));
		await closes(await opens(page.getByRole('button', { name: 'Scan a card' }), 'Scan cards'));
		const detail = await opens(
			page.locator('main').getByRole('button', { name: 'Inferno Titan', exact: true }),
			'Card details',
		);
		await expect(detail.getByRole('heading', { level: 2, name: 'Inferno Titan' })).toBeVisible();
		await closes(detail);
	});
}
