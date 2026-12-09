import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, ready, test } from '../harness/web.ts';

/**
 * From the index: Kor Outfitter (white common creature, mana value 2, Kieran Yanner), Thermokarst
 * (green uncommon sorcery, 3, Ken Meyer, Jr.), Forest (colourless common land, 0, David O'Connor).
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Thermokarst,ice,268
1,Forest,5ed,446
`;
const HELD = ['Forest', 'Kor Outfitter', 'Thermokarst'];

/** Every value of each attribute facet, and every artist of the library, as the address carries them. */
const EVERY: Record<string, string> = {
	rarity: 'common,uncommon,rare,special,mythic,bonus',
	type: 'creature,instant,sorcery,artifact,enchantment,planeswalker,land,battle,legendary',
	artist: "Kieran Yanner,Ken Meyer%2C Jr.,David O'Connor",
	color: 'W,U,B,R,G,C,M',
	mv: '0,1,2,3,4,5,6+',
};

/** The names on the grid's tiles, sorted. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

// Opening an address exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.gone-printing at ${vp}: the attribute facets (rarity, type, artist, colour, mana value) leave out the cards whose printing the index no longer holds`, async ({
		server,
		startServer,
		open,
	}) => {
		await importCards(server, LIBRARY);
		await server.stop();
		// Two cards whose printing the index does not hold, as after an index refresh that dropped them.
		const db = new DatabaseSync(path.join(server.dataDir, 'cards.db'));
		const add = db.prepare(
			'INSERT INTO cards (card_id, scryfall_id, name, set_code, collector_number, foil, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
		);
		const at = '2026-03-01T10:00:00.000Z';
		add.run('gone-zen', 'ffffffff-0000-4000-8000-000000000001', 'Gone Outfitter', 'zen', '999', 2, at, at);
		add.run('gone-qqq', 'ffffffff-0000-4000-8000-000000000002', 'Lost Relic', 'qqq', '7', 1, at, at);
		db.close();
		const restarted = await startServer({ dataDir: server.dataDir });

		const page = await open(restarted, vp);
		await expect
			.poll(() => shown(page), 'no filter: all five')
			.toEqual(['Gone Outfitter', ...HELD, 'Lost Relic'].sort());
		for (const [key, values] of Object.entries(EVERY)) {
			await page.goto(`${restarted.lanUrl}/?${new URLSearchParams({ [key]: values })}`);
			await ready(page);
			await expect.poll(() => shown(page), `every ${key}`).toEqual(HELD);
		}
	});
}
