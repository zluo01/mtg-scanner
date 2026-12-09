import { importCards, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, MOUSE_VIEWPORTS, press, test } from '../harness/web.ts';

/** Added one after another (Last Modified), so that Abu Ja'far is the fifth tile, newest first. */
const LIBRARY = `Count,Name,Edition,Collector Number,Last Modified
1,Kor Outfitter,zen,21,2026-01-01 10:00:00
1,Black Lotus,vma,4,2026-01-02 10:00:00
1,Abu Ja'far,arn,1,2026-01-03 10:00:00
1,Lotus Cobra,zen,168,2026-01-04 10:00:00
1,Hamletback Goliath,m13,136,2026-01-05 10:00:00
1,Inferno Titan,m11,146,2026-01-06 10:00:00
1,Force of Will,mp2,14,2026-01-07 10:00:00
`;

const tiles = (page: import('@playwright/test').Page) => page.locator('main .grid > button');

// A tile is pressed at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.grid.tile-opens-detail at ${vp}: a press on a tile opens the card detail of that card`, async ({
		server,
		open,
	}) => {
		const abu = await printing('arn', '1');
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const tile = tiles(page).nth(4);
		await expect(tile, 'the fifth tile').toContainText(abu.name);
		await press(tile);
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(detail.getByRole('heading', { level: 2 }), 'the detail of that card').toHaveText(abu.name);
	});
}

// A keyboard is used where there is one: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.library.grid.tile-keyboard at ${vp}: Enter, and after Escape Space, on the focused first tile opens the card detail of that card`, async ({
		server,
		open,
	}) => {
		const will = await printing('mp2', '14');
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const first = tiles(page).first();
		await expect(first, 'the first tile, the newest card').toContainText(will.name);
		const detail = page.getByRole('dialog', { name: 'Card details' });
		const title = detail.getByRole('heading', { level: 2 });

		await first.focus();
		await page.keyboard.press('Enter');
		await expect(title, 'Enter: the detail of that card').toHaveText(will.name);
		await page.keyboard.press('Escape');
		await expect(detail).toBeHidden();
		await first.focus();
		await page.keyboard.press('Space');
		await expect(title, 'Space: the detail of that card').toHaveText(will.name);
	});
}
