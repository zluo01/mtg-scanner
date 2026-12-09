import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS } from '../harness/web.ts';

/** From the index: Kor Outfitter of Zendikar (zen 21) and Inferno Titan (m11 146). */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Inferno Titan,m11,146
`;

/** The names on the grid's tiles, sorted. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

// Typing into the search field exists at every viewport (the phone's field opens from the header).
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.search.gone-printing at ${vp}: a card whose printing the index no longer holds is still found by its name, set code and set and number, which the library keeps, and not by the set name, which only the index gave`, async ({
		server,
		startServer,
		open,
	}) => {
		await importCards(server, LIBRARY);
		await server.stop();
		// Two cards whose printing the index does not hold, as after an index refresh that dropped them.
		const db = new DatabaseSync(path.join(server.dataDir, 'cards.db'));
		const add = db.prepare(
			'INSERT INTO cards (card_id, scryfall_id, name, set_code, collector_number, foil, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)',
		);
		const at = '2026-03-01T10:00:00.000Z';
		add.run('gone-zen', 'ffffffff-0000-4000-8000-000000000001', 'Gone Outfitter', 'zen', '999', at, at);
		add.run('gone-qqq', 'ffffffff-0000-4000-8000-000000000002', 'Lost Relic', 'qqq', '7', at, at);
		db.close();
		const restarted = await startServer({ dataDir: server.dataDir });

		const page = await open(restarted, vp);
		const field = page.getByPlaceholder('Search names and sets');
		if (VIEWPORTS[vp].viewport.width < 640)
			await press(page.getByRole('button', { name: 'Search', exact: true }));
		for (const [text, names] of [
			['gone', ['Gone Outfitter']],
			['qqq', ['Lost Relic']],
			['zen 999', ['Gone Outfitter']],
			// The set name Zendikar comes from the index: Gone Outfitter, of zen, has none.
			['zendikar', ['Kor Outfitter']],
		] as const) {
			await field.fill('');
			await expect(page.locator('main .grid > button'), 'all four first').toHaveCount(4);
			await field.fill(text);
			await expect.poll(() => shown(page), text).toEqual(names);
		}
	});
}
