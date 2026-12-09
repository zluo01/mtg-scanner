import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

const LIBRARY = `Count,Name,Edition,Collector Number,Foil
2,Force of Will,mp2,14,foil
3,Kor Outfitter,zen,21,
1,Bubbling Beebles,uds,29,
`;

/** The names on the grid's tiles, sorted; the grid is read behind the open card detail. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

// The card detail's copy buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.detail-change at ${vp}: under "More than one copy", the grid follows each change made in the card detail`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?copies=multi&sort=name' });
		await expect.poll(() => shown(page)).toEqual(['Force of Will', 'Kor Outfitter']);
		await press(page.locator('main .grid > button', { hasText: 'Force of Will' }));
		const detail = page.getByRole('dialog', { name: 'Card details' });

		await press(detail.getByRole('button', { name: 'One fewer copy' }));
		await expect.poll(() => shown(page), 'one copy left').toEqual(['Kor Outfitter']);
		await press(detail.getByRole('button', { name: 'One more copy' }));
		await expect.poll(() => shown(page), 'two copies again').toEqual(['Force of Will', 'Kor Outfitter']);
		await expect(detail, 'all of it with the detail open').toBeVisible();
	});
}
