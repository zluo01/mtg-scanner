import type { Page } from '@playwright/test';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

/** Make the choice in Settings, as a person does: each segment of `presses` in turn. */
async function choose(page: Page, presses: readonly string[]) {
	await press(page.getByRole('button', { name: 'Settings' }));
	const settings = page.getByRole('dialog', { name: 'Settings' });
	for (const name of presses) {
		await press(settings.getByRole('group', { name: 'Appearance' }).getByRole('button', { name }));
	}
}

/**
 * Reload with the app's script held back: the page, its inline script and its stylesheet, no app. Returns
 * what is seen meanwhile, and `start()`, which lets the script through and waits for the app.
 */
async function reloadBeforeTheApp(page: Page) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route('**/assets/index-*.js', async (route) => {
		await held;
		await route.continue();
	});
	await page.reload({ waitUntil: 'commit' });
	const seen = () =>
		page.evaluate(() => ({
			app: document.getElementById('root')?.childElementCount ?? null,
			page: document.body ? getComputedStyle(document.body).backgroundColor : null,
			scheme: getComputedStyle(document.documentElement).colorScheme,
			dataTheme: document.documentElement.dataset.theme ?? null,
			chrome: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
		}));
	const start = async () => {
		release();
		await ready(page);
	};
	return { seen, start };
}

/** Phase 5, Appearance and Visual design: the light palette's page `#F0F2F5`, its scheme, its chrome colour. */
const LIGHT = { page: 'rgb(240, 242, 245)', scheme: 'light', chrome: '#f0f2f5' };

/**
 * Light and System, each chosen where its palette differs from what a flash would show: Light under a dark
 * OS, System after Dark under a light OS. Before the app runs, the light page and its mark; the chrome
 * colour is the app's to set, once it has started (the moment before is left: see the routes' notes).
 */
const LIGHT_ROUTES = [
	{ id: 'light', os: 'dark', presses: ['Light'], mark: 'light', as: 'Light chosen under a dark OS' },
	{
		id: 'system',
		os: 'light',
		presses: ['Dark', 'System'],
		mark: null,
		as: 'System chosen (after Dark) under a light OS',
	},
] as const;

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.theme.before-first-paint.dark at ${vp}: with Dark chosen under a light OS, the page is already dark, marked data-theme "dark", with a dark theme-color, before the app's script has run`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp, { colorScheme: 'light' });
		await choose(page, ['Dark']);

		const { seen, start } = await reloadBeforeTheApp(page);
		// Phase 5, Appearance: the dark palette's page #1C2027, its colour scheme, and the chrome colour.
		await expect
			.poll(seen, 'the stylesheet applied, the app not yet run')
			.toEqual({ app: 0, page: 'rgb(28, 32, 39)', scheme: 'dark', dataTheme: 'dark', chrome: '#1c2027' });
		await start();
	});

	for (const r of LIGHT_ROUTES) {
		const mark = r.mark ? `marked data-theme "${r.mark}"` : 'with no data-theme';
		test(`2b.theme.before-first-paint.${r.id} at ${vp}: with ${r.as}, the page is already light, ${mark}, before the app's script has run, and theme-color is the light palette's once the app has started`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp, { colorScheme: r.os });
			await choose(page, r.presses);

			const { seen, start } = await reloadBeforeTheApp(page);
			await expect
				.poll(async () => {
					const { app, page: colour, scheme, dataTheme } = await seen();
					return { app, page: colour, scheme, dataTheme };
				}, 'the stylesheet applied, the app not yet run')
				.toEqual({ app: 0, page: LIGHT.page, scheme: LIGHT.scheme, dataTheme: r.mark });
			await start();
			expect((await seen()).chrome, 'the chrome colour, once the app has started').toBe(LIGHT.chrome);
		});
	}
}
