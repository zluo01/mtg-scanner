import type { Page } from '@playwright/test';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * Phase 5, Appearance and Visual design: the page colour of each palette (light `#F0F2F5`, dark
 * `#1C2027`), `color-scheme` following it, and the `theme-color` meta tracking the resolved palette.
 */
const PALETTE = {
	light: { page: 'rgb(240, 242, 245)', scheme: 'light', chrome: '#f0f2f5' },
	dark: { page: 'rgb(28, 32, 39)', scheme: 'dark', chrome: '#1c2027' },
};

/** What a person gets and what the app keeps: the palette drawn, the stored choice, the root's mark. */
const appearance = (page: Page) =>
	page.evaluate(() => ({
		page: getComputedStyle(document.body).backgroundColor,
		scheme: getComputedStyle(document.documentElement).colorScheme,
		chrome: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
		stored: localStorage.getItem('mtg-theme'),
		dataTheme: document.documentElement.dataset.theme ?? null,
	}));

type Choice = 'System' | 'Light' | 'Dark';
type Scheme = 'light' | 'dark';

/**
 * Each route: the OS setting, the choice already made before Settings opens (the opposite palette,
 * so that the press visibly changes it), the segment pressed, and the palette it resolves to.
 */
const ROUTES: { id: string; os: Scheme; before: Scheme | null; press: Choice; resolved: Scheme }[] = [
	{ id: 'choose-light.os-light', os: 'light', before: 'dark', press: 'Light', resolved: 'light' },
	{ id: 'choose-light.os-dark', os: 'dark', before: null, press: 'Light', resolved: 'light' },
	{ id: 'choose-dark.os-light', os: 'light', before: null, press: 'Dark', resolved: 'dark' },
	{ id: 'choose-dark.os-dark', os: 'dark', before: 'light', press: 'Dark', resolved: 'dark' },
	{ id: 'choose-system.os-light', os: 'light', before: 'dark', press: 'System', resolved: 'light' },
	{ id: 'choose-system.os-dark', os: 'dark', before: 'light', press: 'System', resolved: 'dark' },
];

// Settings and its Appearance control exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const r of ROUTES) {
		const kept =
			r.press === 'System'
				? 'the stored choice removed and no data-theme'
				: `mtg-theme and data-theme "${r.resolved}"`;
		test(`2b.theme.${r.id} at ${vp}: ${r.press} under a ${r.os} OS gives the ${r.resolved} palette, ${kept}, and a theme-color of the ${r.resolved} page`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp, {
				colorScheme: r.os,
				storage: r.before ? { 'mtg-theme': r.before } : undefined,
			});
			const other = r.resolved === 'light' ? 'dark' : 'light';
			expect((await appearance(page)).page, 'the other palette before the press').toBe(PALETTE[other].page);
			await press(page.getByRole('button', { name: 'Settings' }));
			const settings = page.getByRole('dialog', { name: 'Settings' });

			await press(settings.getByRole('group', { name: 'Appearance' }).getByRole('button', { name: r.press }));

			const { page: colour, scheme, chrome } = PALETTE[r.resolved];
			const choice = r.press === 'System' ? null : r.resolved;
			await expect
				.poll(() => appearance(page))
				.toEqual({ page: colour, scheme, chrome, stored: choice, dataTheme: choice });
		});
	}
}
