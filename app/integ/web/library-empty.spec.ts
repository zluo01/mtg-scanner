import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

// The empty state's two buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.empty.scan-button at ${vp}: "Scan a card" in the empty library opens the scanner`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		await press(page.locator('main').getByRole('button', { name: 'Scan a card' }));
		await expect(page.getByRole('dialog', { name: 'Scan cards' })).toBeVisible();
	});

	test(`2b.library.empty.import-button at ${vp}: "Import from Moxfield" in the empty library opens Settings, where the import is`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		await press(page.locator('main').getByRole('button', { name: 'Import from Moxfield' }));
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await expect(settings.getByRole('heading', { name: 'Import from Moxfield' })).toBeVisible();
	});
}
