import type { Page } from '@playwright/test';
import { ALL_VIEWPORTS, assertGridMatchesLibrary, expect, press, ready, test } from '../harness/web.ts';

/** Phase 5, Appearance and Visual design: each palette's page colour, `color-scheme`, `theme-color`. */
const PALETTE = {
	light: { page: 'rgb(240, 242, 245)', scheme: 'light', chrome: '#f0f2f5' },
	dark: { page: 'rgb(28, 32, 39)', scheme: 'dark', chrome: '#1c2027' },
};

const appearance = (page: Page) =>
	page.evaluate(() => ({
		page: getComputedStyle(document.body).backgroundColor,
		scheme: getComputedStyle(document.documentElement).colorScheme,
		chrome: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
		stored: localStorage.getItem('mtg-theme'),
		dataTheme: document.documentElement.dataset.theme ?? null,
	}));

/**
 * Each choice is made under the OS setting it differs from, so that only the kept choice can give
 * what is seen afterwards. System is chosen after Light, so a Light left behind would show.
 */
const CHOICES = [
	{ name: 'light', os: 'dark', presses: ['Light'], seen: 'light', kept: 'light' },
	{ name: 'dark', os: 'light', presses: ['Dark'], seen: 'dark', kept: 'dark' },
	{ name: 'system', os: 'dark', presses: ['Light', 'System'], seen: 'dark', kept: null },
] as const;

/** Make the choice in Settings, as a person does, and close the sheet. */
async function choose(page: Page, presses: readonly string[]) {
	await press(page.getByRole('button', { name: 'Settings' }));
	const settings = page.getByRole('dialog', { name: 'Settings' });
	for (const name of presses) {
		await press(settings.getByRole('group', { name: 'Appearance' }).getByRole('button', { name }));
	}
	await press(settings.getByRole('button', { name: 'Close' }));
	await expect(settings).toBeHidden();
}

// A reload and a new tab exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const c of CHOICES) {
		const label = c.presses.at(-1)!;
		const expected = () => ({ ...PALETTE[c.seen], stored: c.kept, dataTheme: c.kept });

		test(`2b.theme.reload.${c.name} at ${vp}: ${label} chosen under a ${c.os} OS is kept in localStorage and applied after a reload, and Settings shows it chosen`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp, { colorScheme: c.os });
			await choose(page, c.presses);

			await page.reload();
			await ready(page);

			expect(await appearance(page)).toEqual(expected());
			await press(page.getByRole('button', { name: 'Settings' }));
			const appearanceControl = page
				.getByRole('dialog', { name: 'Settings' })
				.getByRole('group', { name: 'Appearance' });
			await expect(appearanceControl.getByRole('button', { name: label })).toHaveAttribute(
				'aria-pressed',
				'true',
			);
		});

		test(`2b.theme.new-tab.${c.name} at ${vp}: ${label} chosen under a ${c.os} OS applies in a new tab of the same browser`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp, { colorScheme: c.os });
			await choose(page, c.presses);

			const tab = await page.context().newPage();
			await tab.goto(server.lanUrl);
			await ready(tab);

			expect(await appearance(tab)).toEqual(expected());
			// A tab not made by `open` is not checked at the end of the route.
			await assertGridMatchesLibrary(tab, server);
		});
	}
}
