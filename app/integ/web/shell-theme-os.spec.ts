import type { Page } from '@playwright/test';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

/** Phase 5, Appearance and Visual design: each palette's page colour, `color-scheme`, `theme-color`. */
const PALETTE = {
	light: { page: 'rgb(240, 242, 245)', scheme: 'light', chrome: '#f0f2f5' },
	dark: { page: 'rgb(28, 32, 39)', scheme: 'dark', chrome: '#1c2027' },
};

/** What is drawn and how the root is marked; storage is not read, since it may be blocked. */
const drawn = (page: Page) =>
	page.evaluate(() => ({
		page: getComputedStyle(document.body).backgroundColor,
		scheme: getComputedStyle(document.documentElement).colorScheme,
		chrome: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
		dataTheme: document.documentElement.dataset.theme ?? null,
	}));

async function choose(page: Page, name: string) {
	await press(page.getByRole('button', { name: 'Settings' }));
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await press(settings.getByRole('group', { name: 'Appearance' }).getByRole('button', { name }));
	await press(settings.getByRole('button', { name: 'Close' }));
	await expect(settings).toBeHidden();
}

// The OS setting can change, and the app be opened and reloaded, at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.theme.os-flip at ${vp}: with System chosen the palette and the chrome colour follow the OS as it flips and back; with Light or Dark chosen they stay`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp, { colorScheme: 'dark' });
		for (const [choice, mark] of [
			['System', null],
			['Light', 'light'],
			['Dark', 'dark'],
		] as const) {
			await choose(page, choice);
			for (const os of ['light', 'dark'] as const) {
				await page.emulateMedia({ colorScheme: os });
				const resolved = mark ?? os;
				await expect
					.poll(() => drawn(page), `${choice} chosen, the OS ${os}`)
					.toEqual({ ...PALETTE[resolved], dataTheme: mark });
			}
		}
	});

	test(`2b.theme.storage-blocked at ${vp}: with localStorage refusing every access the app follows the OS, a choice of Light still applies, and after a reload it follows the OS again; no error escapes`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp, { colorScheme: 'dark' });
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(e.message));
		// As in a private window that refuses storage: every access throws, from the first script on.
		await page.context().addInitScript(() => {
			Object.defineProperty(window, 'localStorage', {
				configurable: true,
				get() {
					throw new DOMException('The operation is insecure.', 'SecurityError');
				},
			});
		});
		await page.reload();
		await ready(page);
		expect(await drawn(page), 'following the OS').toEqual({ ...PALETTE.dark, dataTheme: null });

		await choose(page, 'Light');
		expect(await drawn(page), 'Light, applied in memory').toEqual({ ...PALETTE.light, dataTheme: 'light' });

		await page.reload();
		await ready(page);
		expect(await drawn(page), 'nothing kept: the OS again').toEqual({ ...PALETTE.dark, dataTheme: null });
		expect(errors).toEqual([]);
	});
}
