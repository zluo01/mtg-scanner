import type { Locator, Page } from '@playwright/test';
import { addCard, photo, printing, rows, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Kor Outfitter (zen 21) scanned `n` times, foil or not: one card of `n` copies, with a photo. */
async function korOf(server: Server, n: number, foil = false) {
	const kor = await printing('zen', '21');
	let id = '';
	for (let i = 0; i < n; i++)
		id = (await addCard(server, kor.scryfall_id, { foil, photo: 'single-zen-21.jpg' })).card.card_id;
	return id;
}

/** The grid as a person reads it: each tile's name (with its copies), its set and number, and "foil". */
const grid = (page: Page) =>
	page
		.locator('main .grid > button')
		.evaluateAll((tiles) =>
			tiles
				.map((t) =>
					[
						t.getAttribute('aria-label'),
						t.querySelectorAll('p')[1]?.textContent,
						t.textContent?.includes('Foil') && 'foil',
					]
						.filter(Boolean)
						.join(' | '),
				)
				.sort(),
		);

/** A tile pressed, by its name and copies: the card's detail, once open. */
async function detailOf(page: Page, name: string): Promise<Locator> {
	await press(page.locator('main').getByRole('button', { name, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2 })).toBeVisible();
	return detail;
}

/** "Delete from library": the question, read from beside its Cancel. */
async function askToDelete(detail: Locator): Promise<Locator> {
	await press(detail.getByRole('button', { name: 'Delete from library' }));
	return detail.getByRole('button', { name: 'Cancel' }).locator('..');
}

/** Delete pressed at the question: the server's answer to the DELETE it sends. */
async function confirmDelete(detail: Locator) {
	const sent = detail.page().waitForResponse((r) => r.request().method() === 'DELETE');
	await press(detail.getByRole('button', { name: 'Delete', exact: true }));
	return sent;
}

// A tile, the detail's foil switch and Delete, choosing a photo, Add and Close exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.pair.add-then-delete at ${vp}: the Kor Outfitter just joined on this screen (foil x4 switched to not foil, into the not foil card: x5), deleted from its open detail: the question names its photo, the DELETE goes to the card it joined, and the card is gone`, async ({
		server,
		open,
	}) => {
		await korOf(server, 4, true);
		const plain = await korOf(server, 1);
		const page = await open(server, vp);
		const detail = await detailOf(page, 'Kor Outfitter, 4 copies');
		const joined = detail.page().waitForResponse((r) => r.request().method() === 'PUT');
		await press(detail.getByRole('button', { name: 'Foil', exact: true }));
		expect((await (await joined).json()).card, 'joined').toMatchObject({ card_id: plain, count: 5 });
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter, 5 copies | ZEN 21']);

		const question = await askToDelete(detail);
		await expect(question, 'the card it joined has a photo (Phase 6, open decision 20)').toContainText(
			/photo/i,
		);
		const reply = await confirmDelete(detail);

		expect(new URL(reply.url()).pathname, 'the card joined').toBe(`/api/cards/${plain}`);
		await expect(detail).toBeHidden();
		await expect.poll(() => grid(page), 'gone from the grid').toEqual([]);
		// Gone; that its photo goes with it is checked when the route ends (no photo may be left without a card).
		expect(rows(server)).toEqual([]);
	});

	test(`2b.cards.pair.delete-then-add at ${vp}: after Kor Outfitter is deleted on this screen, a scan of it says nothing of a card already held; Add makes a new card, not merged, with its own photo`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 1);
		const page = await open(server, vp);
		const detail = await detailOf(page, 'Kor Outfitter');
		await askToDelete(detail);
		await confirmDelete(detail);
		await expect(detail).toBeHidden();

		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
		await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
		await expect(scanner.getByText(/already have/), 'nothing held any more').toHaveCount(0);
		const sent = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		const added = await sent;

		const fresh = new URL(added.url()).searchParams.get('card_id');
		expect(fresh, 'a new card id').not.toBe(id);
		expect(added.status()).toBe(201);
		expect(await added.json()).toMatchObject({ merged: false, card: { card_id: fresh, has_photo: true } });
		await press(scanner.getByRole('button', { name: 'Close' }));
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter | ZEN 21']);
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[fresh, 1]]);
	});
}
