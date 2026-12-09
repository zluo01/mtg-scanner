import { addCard, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

// Opening cards and the art/photo switch exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.image.reset-other-card at ${vp}: after Your photo on one card, another card with a photo opens on its own art, the switch on Card art (photos not preferred)`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const kor = await printing('zen', '21');
		await addCard(server, titan.scryfall_id);
		await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' });
		const page = await open(server, vp);
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await press(page.locator('main').getByRole('button', { name: titan.name, exact: true }));
		await press(detail.getByRole('button', { name: 'Your photo' }));
		await expect(detail.getByRole('button', { name: 'Your photo' })).toHaveAttribute('aria-pressed', 'true');
		await press(detail.getByRole('button', { name: 'Close' }));
		await expect(detail).toBeHidden();

		await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));

		await expect(detail.getByRole('heading', { level: 2, name: kor.name })).toBeVisible();
		await expect(detail.getByRole('button', { name: 'Card art' })).toHaveAttribute('aria-pressed', 'true');
		await expect
			.poll(async () => {
				const src = await detail.getByRole('img', { name: kor.name }).getAttribute('src');
				const url = new URL(src!, page.url());
				return [url.host, url.pathname.split('/').at(-1)];
			}, "its printing's art")
			.toEqual(['cards.scryfall.io', `${kor.scryfall_id}.jpg`]);
	});
}
