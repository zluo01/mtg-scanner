import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, ready, test } from '../harness/web.ts';

/** From the index: a bonus, a mythic, an uncommon and a common card, of four sets. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Inferno Titan,m11,146
1,Black Lotus,vma,4
1,Abu Ja'far,arn,1
`;
/** The two cards added below, whose printing the index does not hold. */
const GONE = ['Gone Outfitter', 'Lost Relic'] as const;

/** The names on the grid's tiles, in grid order. */
const names = (page: Page) => page.locator('main .grid > button > p:first-of-type').allTextContents();

// Opening an address exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.sort.gone-printing at ${vp}: by rarity and by newest set the cards whose printing the index no longer holds come last; by name they take their place by name`, async ({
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
		// Added last, so that "Recently added" would put them first.
		const at = '2099-01-01T10:00:00.000Z';
		add.run('gone-zen', 'ffffffff-0000-4000-8000-000000000001', GONE[0], 'zen', '999', at, at);
		add.run('gone-qqq', 'ffffffff-0000-4000-8000-000000000002', GONE[1], 'qqq', '7', at, at);
		db.close();
		const restarted = await startServer({ dataDir: server.dataDir });

		// filters.ts: "a card with no rarity goes last", "unknown release dates last".
		const page = await open(restarted, vp, { path: '/?sort=rarity' });
		await expect.poll(async () => (await names(page)).slice(-2).sort(), 'by rarity').toEqual([...GONE]);
		await page.goto(`${restarted.lanUrl}/?sort=release`);
		await ready(page);
		await expect.poll(async () => (await names(page)).slice(-2).sort(), 'by newest set').toEqual([...GONE]);
		// README, Find: a sort by name; these cards have names like any other.
		await page.goto(`${restarted.lanUrl}/?sort=name`);
		await ready(page);
		await expect
			.poll(() => names(page), 'by name')
			.toEqual([
				"Abu Ja'far",
				'Black Lotus',
				'Gone Outfitter',
				'Inferno Titan',
				'Kor Outfitter',
				'Lost Relic',
			]);
	});
}
