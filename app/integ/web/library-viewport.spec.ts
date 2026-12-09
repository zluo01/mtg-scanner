import type { Page } from '@playwright/test';
import { importCards, indexOf } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS } from '../harness/web.ts';

/** Forty cards of Zendikar from the index. */
async function zendikar(): Promise<string> {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 40);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	return `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n`;
}

/** The card grid's columns at each viewport (Phase 6, Configuration, Viewports). */
const COLUMNS = { phone: 3, tablet: 5, '1080p': 6, '2k': 6, '4k': 6 };

/** How many tiles share the first tile's row. */
const columns = (page: Page) =>
	page
		.locator('main .grid > button')
		.evaluateAll(
			(tiles) =>
				tiles.filter((t) => t.getBoundingClientRect().top === tiles[0]!.getBoundingClientRect().top).length,
		);

/** The sheet's place: on the bottom edge across the whole width, or centred. */
async function placement(page: Page, toolbar: RegExp, dialog: string) {
	await press(page.getByRole('button', { name: toolbar }));
	const sheet = page.getByRole('dialog', { name: dialog });
	await expect(sheet).toBeVisible();
	const at = await sheet.evaluate((d) => {
		const r = d.getBoundingClientRect();
		const laidOut = document.documentElement.getBoundingClientRect().width;
		if (r.left === 0 && r.right === laidOut && r.bottom === innerHeight) return 'bottom sheet';
		return r.top === innerHeight - r.bottom && r.left === laidOut - r.right ? 'centred modal' : 'elsewhere';
	});
	await press(sheet.getByRole('button', { name: 'Close' }));
	await expect(sheet).toBeHidden();
	return at;
}

// Each route is one viewport: the library opened there, in the dark and the light theme.
for (const vp of ALL_VIEWPORTS) {
	const narrow = VIEWPORTS[vp].viewport.width < 640;
	const sheets = narrow ? 'bottom sheet' : 'centred modal';
	test(`2b.library.viewport.${vp} at ${vp}: ${COLUMNS[vp]} grid columns, the sort and filter sheets are each a ${sheets}, and the search is ${narrow ? 'an icon' : 'the inline field'}, in both themes`, async ({
		server,
		open,
	}) => {
		await importCards(server, await zendikar());
		for (const colorScheme of ['dark', 'light'] as const) {
			const page = await open(server, vp, { colorScheme });
			expect(await columns(page), `${colorScheme}: the grid's columns`).toBe(COLUMNS[vp]);
			expect(await placement(page, /^Sort:/, 'Sort cards'), `${colorScheme}: the sort sheet`).toBe(sheets);
			expect(await placement(page, /^Filters/, 'Filters'), `${colorScheme}: the filter sheet`).toBe(sheets);
			const icon = page.getByRole('button', { name: 'Search', exact: true });
			const field = page.getByPlaceholder('Search names and sets');
			if (narrow) {
				await expect(icon, `${colorScheme}: the search icon`).toBeVisible();
				await expect(field, `${colorScheme}: no inline field`).toBeHidden();
			} else {
				await expect(field, `${colorScheme}: the inline field`).toBeVisible();
				await expect(icon, `${colorScheme}: no search icon`).toBeHidden();
			}
		}
	});
}
