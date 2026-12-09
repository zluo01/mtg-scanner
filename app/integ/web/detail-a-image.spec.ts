import type { Locator, Page } from '@playwright/test';
import { addCard, library, printing, request, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

const NAME = 'Inferno Titan';

/** Inferno Titan's detail, opened from its tile (the only one); the image it shows, and the art/photo switch. */
async function openTitan(page: Page) {
	await press(page.locator('main .grid > button', { hasText: NAME }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name: NAME })).toBeVisible();
	return {
		image: detail.getByRole('img', { name: NAME }),
		art: detail.getByRole('button', { name: 'Card art' }),
		photo: detail.getByRole('button', { name: 'Your photo' }),
	};
}

/** Where the image comes from: the host (empty for the app's own), the path and the `v` it carries. */
const source = async (image: Locator) => {
	const url = new URL((await image.getAttribute('src'))!, image.page().url());
	return {
		host: url.host === new URL(image.page().url()).host ? '' : url.host,
		path: url.pathname,
		v: url.searchParams.get('v'),
	};
};
/** The printing's art on Scryfall, by its id. */
const artOf = async (image: Locator) => {
	const { host, path } = await source(image);
	return [host, path.split('/').at(-1)];
};

// Opening a card and the art/photo switch exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.image.initial at ${vp}: with photos not preferred, a card with a photo opens on the printing's art, the switch on Card art`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id);
		const page = await open(server, vp);

		const { image, art, photo } = await openTitan(page);

		await expect.poll(() => artOf(image)).toEqual(['cards.scryfall.io', `${titan.scryfall_id}.jpg`]);
		await expect(art).toHaveAttribute('aria-pressed', 'true');
		await expect(photo).toHaveAttribute('aria-pressed', 'false');
	});

	test(`2b.cards.detail.image.pref-on at ${vp}: with photos preferred, a card with a photo opens on its photo, the switch on Your photo`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const { card } = await addCard(server, titan.scryfall_id);
		const page = await open(server, vp, { storage: { 'mtg-show-user-images': 'true' } });

		const { image, art, photo } = await openTitan(page);

		await expect.poll(async () => (await source(image)).path).toBe(`/scans/${card.card_id}.jpg`);
		await expect
			.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth > 0), 'the photo shown')
			.toBe(true);
		await expect(photo).toHaveAttribute('aria-pressed', 'true');
		await expect(art).toHaveAttribute('aria-pressed', 'false');
	});

	test(`2b.cards.detail.image.photo at ${vp}: Your photo shows /scans/<card id>.jpg?v=<updated_at>; nothing is stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const { card } = await addCard(server, titan.scryfall_id);
		// A copy more since the scan, so that the card's updated_at is not its created_at.
		await request(server, `/api/cards/${card.card_id}`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ count_change: 1 }),
		});
		const [held] = await library(server);
		expect(held!.updated_at).not.toBe(held!.created_at);
		const page = await open(server, vp);
		const { image, photo } = await openTitan(page);
		const stored = snapshot(server);

		await press(photo);

		await expect
			.poll(() => source(image))
			.toEqual({ host: '', path: `/scans/${card.card_id}.jpg`, v: held!.updated_at });
		await expect
			.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth > 0), 'the photo shown')
			.toBe(true);
		await expect(photo).toHaveAttribute('aria-pressed', 'true');
		expect(snapshot(server)).toEqual(stored);
	});

	test(`2b.cards.detail.image.art at ${vp}: Card art, from the photo, shows the printing's art on Scryfall; nothing is stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const { card } = await addCard(server, titan.scryfall_id);
		const page = await open(server, vp);
		const { image, art, photo } = await openTitan(page);
		await press(photo);
		await expect.poll(async () => (await source(image)).path).toBe(`/scans/${card.card_id}.jpg`);
		const stored = snapshot(server);

		await press(art);

		await expect.poll(() => artOf(image)).toEqual(['cards.scryfall.io', `${titan.scryfall_id}.jpg`]);
		await expect(art).toHaveAttribute('aria-pressed', 'true');
		expect(snapshot(server)).toEqual(stored);
	});
}
