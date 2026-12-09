import { ALL_VIEWPORTS, expect, test } from '../harness/web.ts';

// Opening the app exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.first-load.empty-library at ${vp}: an empty library opens on the empty state, "Your collection starts here" with "Scan a card" and "Import from Moxfield"; the toolbar reads "No cards yet"; no grid`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const main = page.locator('main');
		await expect(main.getByRole('heading', { name: 'Your collection starts here' })).toBeVisible();
		await expect(main.getByRole('button', { name: 'Scan a card' })).toBeVisible();
		await expect(main.getByRole('button', { name: 'Import from Moxfield' })).toBeVisible();
		await expect(page.locator('header').getByText('No cards yet', { exact: true })).toBeVisible();
		await expect(main.locator('.grid'), 'no grid').toHaveCount(0);
	});

	test(`2b.first-load.slow-library at ${vp}: while the library request is unanswered a spinner fills the main area and the toolbar does not read "No cards yet"; once an empty library comes, it does, over the empty state`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		// The app loaded again from the start, its library request held until the test lets it go.
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route('**/api/library', async (route) => {
			await held;
			await route.continue();
		});
		const asked = page.waitForRequest('**/api/library');
		await page.reload();
		await asked;

		await expect(page.locator('main [role="status"]'), 'the spinner').toBeVisible();
		await expect(page.getByRole('heading', { level: 1, name: 'MTG Scanner' })).toBeVisible();
		await expect(page.locator('header'), 'not while loading').not.toContainText('No cards yet');

		release();
		await expect(page.locator('header').getByText('No cards yet', { exact: true })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Your collection starts here' })).toBeVisible();
		await expect(page.locator('main [role="status"]')).toHaveCount(0);
	});
}
