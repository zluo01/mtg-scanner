import type { Locator, Page } from '@playwright/test';
import { addCard, photo, printing, rows } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** The scanner opened from the page and `file` chosen: its review, once the photo is identified. */
async function reviewOf(page: Page, file: string): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await scanner.locator('input[type=file]').setInputFiles(photo(file));
	await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
	return scanner;
}

/** Add pressed in the review: the server's answer to the POST /api/cards it sends. */
async function add(scanner: Locator) {
	const sent = scanner.page().waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
	await press(scanner.getByRole('button', { name: 'Add', exact: true }));
	return sent;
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

/** The number between One fewer copy and One more copy. */
const copiesOf = (detail: Locator) =>
	detail.getByRole('button', { name: 'One more copy' }).locator('xpath=preceding-sibling::span[1]');

/** One more copy pressed in the open detail: the body of the PUT it sends, and the server's answer. */
async function plus(detail: Locator) {
	const sent = detail.page().waitForResponse((r) => r.request().method() === 'PUT');
	await press(detail.getByRole('button', { name: 'One more copy' }));
	const reply = await sent;
	return { body: reply.request().postDataJSON(), reply };
}

// Choosing a photo, Add, a tile, the detail's copy buttons and Close exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.pair.add-then-plus at ${vp}: Kor Outfitter scanned and added to an empty library is in the grid at once, x1, and its detail shows its photo; One more copy there sends {count_change: 1} for that card and makes it x2`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const page = await open(server, vp);
		const scanner = await reviewOf(page, 'single-zen-21.jpg');
		const added = await add(scanner);
		const id = new URL(added.url()).searchParams.get('card_id');
		expect([added.status(), (await added.json()).merged]).toEqual([201, false]);
		await press(scanner.getByRole('button', { name: 'Close' }));
		await expect(scanner).toBeHidden();
		await expect.poll(() => grid(page), 'in the grid, x1').toEqual(['Kor Outfitter | ZEN 21']);

		await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(copiesOf(detail)).toHaveText('1');
		await press(detail.getByRole('button', { name: 'Your photo' }));
		const shown = detail.getByRole('img', { name: kor.name });
		await expect
			.poll(async () => new URL((await shown.getAttribute('src'))!, page.url()).pathname, 'its photo')
			.toBe(`/scans/${id}.jpg`);
		const { body, reply } = await plus(detail);

		expect(body, 'one copy more, never a total').toEqual({ count_change: 1 });
		expect(new URL(reply.url()).pathname, 'for the card just added').toBe(`/api/cards/${id}`);
		await expect(copiesOf(detail)).toHaveText('2');
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter, 2 copies | ZEN 21']);
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[id, 2]]);
	});

	test(`2b.cards.pair.plus-then-add at ${vp}: after One more copy takes Kor Outfitter to x2 on this screen, a scan of it says before Add that it is held x2 and will be x3; Add folds into that card: x3`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const { card } = await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' });
		const page = await open(server, vp);
		await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await plus(detail);
		await expect(copiesOf(detail)).toHaveText('2');
		await press(detail.getByRole('button', { name: 'Close' }));
		await expect(detail).toBeHidden();

		const scanner = await reviewOf(page, 'single-zen-21.jpg');
		await expect(scanner.getByText(/already have/), 'said before Add').toHaveText(/×2\b.*×3\b/);
		const added = await add(scanner);

		expect(added.status()).toBe(201);
		expect(await added.json()).toMatchObject({ merged: true, card: { card_id: card.card_id, count: 3 } });
		await press(scanner.getByRole('button', { name: 'Close' }));
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter, 3 copies | ZEN 21']);
		// One row, the card it had, x3; that the card keeps its photo is the server's (2a.cards.add.owned-same-foil).
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[card.card_id, 3]]);
	});
}
