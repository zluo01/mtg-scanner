import type { Page } from '@playwright/test';
import { importCards, photo } from '../harness/server.ts';
import { ALL_VIEWPORTS, assertGridMatchesLibrary, expect, press, test } from '../harness/web.ts';

/** Four cards, each added at a time of its own, and Kor Outfitter held both not foil and foil. */
const LIBRARY =
	'Count,Name,Edition,Collector Number,Foil,Last Modified\n' +
	'1,Wings of Aesthir,me2,199,,2020-01-01 10:00:00.000000\n' +
	'2,Kor Outfitter,zen,21,,2021-01-01 10:00:00.000000\n' +
	'1,Kor Outfitter,zen,21,foil,2022-01-01 10:00:00.000000\n' +
	'1,Inferno Titan,m11,146,,2023-01-01 10:00:00.000000\n';

/** A card's detail, opened by its tile. */
async function detail(page: Page, tile: string) {
	await press(page.locator('main').getByRole('button', { name: tile, exact: true }));
	const sheet = page.getByRole('dialog', { name: 'Card details' });
	await expect(sheet.getByRole('heading', { level: 2 })).toBeVisible();
	return sheet;
}

/** A photo scanned and added; the scanner closed. */
async function scanAndAdd(page: Page, file: string) {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await sheet.locator('input[type=file]').setInputFiles(photo(file));
	await press(sheet.getByRole('button', { name: 'Add', exact: true }));
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	await press(sheet.getByRole('button', { name: 'Close' }));
	await expect(sheet).toBeHidden();
}

// Every step is a control that exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.grid.matches-library at ${vp}: after a delete, a new card added by a scan, a scan of a card already held, and a foil flip that folds, each in turn, the grid shows exactly what /api/library holds, in its order`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);

		const wings = await detail(page, 'Wings of Aesthir');
		await press(wings.getByRole('button', { name: 'Delete from library' }));
		await press(wings.getByRole('button', { name: 'Delete', exact: true }));
		await expect(wings).toBeHidden();
		await assertGridMatchesLibrary(page, server);

		await scanAndAdd(page, 'single-neo-172.jpg');
		await assertGridMatchesLibrary(page, server);

		await scanAndAdd(page, 'single-m11-146.jpg');
		await assertGridMatchesLibrary(page, server);

		const foil = await detail(page, 'Kor Outfitter');
		await press(foil.getByRole('button', { name: 'Foil', exact: true }));
		await expect(
			foil.getByRole('button', { name: 'Not foil' }),
			'folded into the card not foil',
		).toBeVisible();
		await press(foil.getByRole('button', { name: 'Close' }));
		await expect(foil).toBeHidden();
		await assertGridMatchesLibrary(page, server);
	});
}
