import type { Page } from '@playwright/test';
import { addCard, importCards, printing, request } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

/** The header's switch between the printings' art and the owner's photos. */
const toggle = (page: Page) => page.locator('header').getByRole('button', { name: /card art|your photos/i });

/** Where a tile's image comes from (`photo <card id>` or `art <printing id>`), and whether it loaded. */
const image = (page: Page, name: string) =>
	page
		.locator('main .grid > button', { hasText: name })
		.locator('img')
		.evaluate((img: HTMLImageElement) => {
			const url = new URL(img.src);
			const what = url.host === 'cards.scryfall.io' ? `art ${url.pathname.split('/').at(-1)}` : url.pathname;
			return `${what}${img.complete && img.naturalWidth > 0 ? '' : ' (not loaded)'}`;
		});

// The header's switch is pressed at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.image.photo-missing at ${vp}: photos chosen while the screen still lists a card another device has deleted with its photo, that tile falls back to its printing's art; the other photo shows`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		const { card: titanCard } = await addCard(server, titan.scryfall_id);
		const { card: korCard } = await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' });
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Lightning Bolt,2ed,162\n');
		const page = await open(server, vp);

		// The other device deletes Kor Outfitter, and its photo with it; this screen has not loaded the library again.
		expect((await request(server, `/api/cards/${korCard.card_id}`, { method: 'DELETE' })).status).toBe(200);
		await press(toggle(page));

		await expect
			.poll(() => image(page, kor.name), 'the deleted card: its art')
			.toBe(`art ${kor.scryfall_id}.jpg`);
		await expect
			.poll(() => image(page, titan.name), 'the other: its photo')
			.toBe(`/scans/${titanCard.card_id}.jpg`);
		// This screen rightly still lists the deleted card: the library is loaded again when the tab comes
		// back into focus (Phase 6, decision 24), which a different device does not make happen.
		await page.close();
	});

	test(`2b.library.image.storage-blocked at ${vp}: with the browser's storage refused, the switch to photos still applies on the page, and a reload opens on art`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const { card } = await addCard(server, titan.scryfall_id);
		const page = await open(server, vp);
		// Storage refused, as in a private window that blocks it: from the next load on.
		await page.context().addInitScript(() => {
			Object.defineProperty(window, 'localStorage', {
				get() {
					throw new DOMException('The operation is insecure.', 'SecurityError');
				},
			});
		});
		await page.reload();
		await ready(page);
		const storage = await page.evaluate(() => {
			try {
				return typeof window.localStorage;
			} catch (err) {
				return (err as Error).name;
			}
		});
		expect(storage, 'storage refused').toBe('SecurityError');

		await press(toggle(page));
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => image(page, titan.name), 'its photo').toBe(`/scans/${card.card_id}.jpg`);

		await page.reload();
		await ready(page);
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
		await expect.poll(() => image(page, titan.name), 'its art').toBe(`art ${titan.scryfall_id}.jpg`);
	});
}
