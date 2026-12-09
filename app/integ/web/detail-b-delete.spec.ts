import type { Page } from '@playwright/test';
import { addCard, importCards, photos, printing, rows } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** A card's detail opened from its tile and "Delete from library" pressed; Delete at the question, and its answer. */
async function deleteFromDetail(page: Page, name: string) {
	await press(page.locator('main').getByRole('button', { name, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name })).toBeVisible();
	await press(detail.getByRole('button', { name: 'Delete from library' }));
	const answered = page.waitForResponse((r) => r.request().method() === 'DELETE');
	await press(detail.getByRole('button', { name: 'Delete', exact: true }));
	return { detail, reply: await answered };
}

// The detail's Delete and its question exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.delete.confirm at ${vp}: Delete at the question, for an imported card, is answered { success: true }; its row is gone, the sheet closes and its tile leaves the grid`, async ({
		server,
		open,
	}) => {
		const wings = await printing('me2', '199');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Wings of Aesthir,me2,199\n');
		const { card: titan } = await addCard(server, (await printing('m11', '146')).scryfall_id);
		const page = await open(server, vp);

		const { detail, reply } = await deleteFromDetail(page, wings.name);

		expect(await reply.json()).toEqual({ success: true });
		expect(
			rows(server).map((r) => r.card_id),
			'its row gone, and only its',
		).toEqual([titan.card_id]);
		await expect(detail).toBeHidden();
		await expect(page.locator('main .grid > button', { hasText: wings.name }), 'its tile').toHaveCount(0);
	});

	test(`2b.cards.detail.delete.confirm-photo at ${vp}: Delete at the question, for a scanned card, removes its row and its photo file; the other card's photo stays`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id);
		const { card: kor } = await addCard(server, (await printing('zen', '21')).scryfall_id, {
			photo: 'single-zen-21.jpg',
		});
		const page = await open(server, vp);

		// The server has answered the delete when this returns.
		await deleteFromDetail(page, titan.name);

		expect(
			rows(server).map((r) => r.card_id),
			'its row gone',
		).toEqual([kor.card_id]);
		expect(photos(server), 'its photo gone, the other kept').toEqual([`${kor.card_id}.jpg`]);
	});
}
