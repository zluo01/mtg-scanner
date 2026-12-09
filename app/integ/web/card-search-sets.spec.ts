import type { Locator } from '@playwright/test';
import { importCards, printing, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, type Fixtures, press, test, type Viewport } from '../harness/web.ts';

/**
 * Wings of Aesthir in the library, its detail open, "Wrong card?" pressed and the search for its name answered:
 * the card search, its list holding none of the printings typed below.
 */
async function searchOpen(server: Server, open: Fixtures['open'], vp: Viewport) {
	const wings = await printing('me2', '199');
	await importCards(server, `Count,Name,Edition,Collector Number\n1,${wings.name},me2,199\n`);
	const page = await open(server, vp);
	await press(page.locator('main').getByRole('button', { name: wings.name, exact: true }));
	const sheet = page.getByRole('dialog', { name: 'Card details' });
	await press(sheet.getByRole('button', { name: 'Wrong card?' }));
	await expect(sheet.getByRole('listitem').first()).toBeVisible();
	return { sheet, field: sheet.getByRole('searchbox') };
}

/** The first row of the list as a person reads it: "name | SET NUMBER" (the artist after the dash left out). */
const firstRow = (sheet: Locator) =>
	sheet
		.locator('li button')
		.first()
		.evaluate((row) =>
			[...row.querySelectorAll('p')]
				.map((p) => (p.textContent ?? '').replace(/\s+/g, ' ').trim().split(' — ')[0])
				.join(' | '),
		);

/**
 * Set code and collector number as Phase 5, section 3 accepts them (`set-number.ts`): "neo 172, neo/172,
 * neo#172, neo:172 and neo-172 (a hyphen only before a digit) ... in any case".
 */
const FORMS: [route: string, typed: string][] = [
	['space', 'zen 21'],
	['slash', 'zen/21'],
	['hash', 'zen#21'],
	['colon', 'zen:21'],
	['hyphen', 'zen-21'],
	['upper', 'ZEN 21'],
];

// Typing into the card search exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const [route, typed] of FORMS) {
		test(`2b.cards.search.setnum.${route} at ${vp}: "${typed}" lists Kor Outfitter ZEN 21 first`, async ({
			server,
			open,
		}) => {
			const kor = await printing('zen', '21');
			const { sheet, field } = await searchOpen(server, open, vp);

			await field.fill(typed);

			await expect.poll(() => firstRow(sheet)).toEqual(`${kor.name} | ZEN 21`);
		});
	}
}
