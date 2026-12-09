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

/** The scanner opened from the page, Foil set as asked and `file` chosen: its review, once identified. */
async function reviewOf(page: Page, file: string, foil = false): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	if (foil) await press(scanner.getByRole('button', { name: 'Not foil' }));
	await scanner.locator('input[type=file]').setInputFiles(photo(file));
	await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
	return scanner;
}

/** Add pressed in the review, then the scanner closed: the server's answer to the POST /api/cards sent. */
async function addAndClose(scanner: Locator) {
	const sent = scanner.page().waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
	await press(scanner.getByRole('button', { name: 'Add', exact: true }));
	const reply = await sent;
	await press(scanner.getByRole('button', { name: 'Close' }));
	await expect(scanner).toBeHidden();
	return reply;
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

/** The detail's foil switch pressed: the server's answer to the PUT it sends. */
async function switchFoil(detail: Locator, from: 'Foil' | 'Not foil') {
	const sent = detail.page().waitForResponse((r) => r.request().method() === 'PUT');
	await press(detail.getByRole('button', { name: from, exact: true }));
	return sent;
}

/** The number between One fewer copy and One more copy. */
const copiesOf = (detail: Locator) =>
	detail.getByRole('button', { name: 'One more copy' }).locator('xpath=preceding-sibling::span[1]');

// Choosing a photo, the scanner's and the detail's foil switches, Add, a tile and Close exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.pair.add-then-foil at ${vp}: a scan of Kor Outfitter added on this screen, folding into the card held (x3), then that card opened and switched to foil: {foil: true} is sent for it, and the same card, x3, becomes foil`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 2);
		const page = await open(server, vp);
		const added = await addAndClose(await reviewOf(page, 'single-zen-21.jpg'));
		expect(await added.json()).toMatchObject({ merged: true, card: { card_id: id, count: 3 } });
		const detail = await detailOf(page, 'Kor Outfitter, 3 copies');

		const reply = await switchFoil(detail, 'Not foil');

		expect(reply.request().postDataJSON()).toEqual({ foil: true });
		expect(new URL(reply.url()).pathname, 'for the card held').toBe(`/api/cards/${id}`);
		expect((await reply.json()).card).toMatchObject({ card_id: id, foil: true, count: 3 });
		await expect(detail.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await expect
			.poll(() => grid(page), 'the same card, foil; no other')
			.toEqual(['Kor Outfitter, 3 copies | ZEN 21 | foil']);
		expect(rows(server).map((r) => [r.card_id, r.foil, r.count])).toEqual([[id, 1, 3]]);
	});

	test(`2b.cards.pair.foil-then-add at ${vp}: after Kor Outfitter x3 is switched to foil on this screen, a scan of it not foil says nothing of a card already held; Add makes a new card, not foil`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 3);
		const page = await open(server, vp);
		const detail = await detailOf(page, 'Kor Outfitter, 3 copies');
		await switchFoil(detail, 'Not foil');
		await expect(detail.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await press(detail.getByRole('button', { name: 'Close' }));
		await expect(detail).toBeHidden();

		const scanner = await reviewOf(page, 'single-zen-21.jpg');
		await expect(scanner.getByRole('button', { name: 'Not foil' })).toHaveAttribute('aria-pressed', 'false');
		await expect(scanner.getByText(/already have/), 'the not foil printing is not held').toHaveCount(0);
		const added = await addAndClose(scanner);

		const query = new URL(added.url()).searchParams;
		expect([added.status(), query.get('foil')]).toEqual([201, '0']);
		expect(await added.json()).toMatchObject({
			merged: false,
			card: { card_id: query.get('card_id'), foil: false },
		});
		await expect
			.poll(() => grid(page))
			.toEqual(['Kor Outfitter | ZEN 21', 'Kor Outfitter, 3 copies | ZEN 21 | foil']);
		expect(rows(server).map((r) => [r.card_id, r.foil, r.count])).toEqual(
			[
				[id, 1, 3],
				[query.get('card_id'), 0, 1],
			].sort(),
		);
	});

	test(`2b.cards.pair.foil-then-add-foil at ${vp}: with Kor Outfitter held foil x3 and not foil x1, a scan of it with Foil on says "in foil ×3 ... ×4" before Add; Add folds into the foil card: x4`, async ({
		server,
		open,
	}) => {
		const foil = await korOf(server, 3, true);
		const plain = await korOf(server, 1);
		const page = await open(server, vp);

		const scanner = await reviewOf(page, 'single-zen-21.jpg', true);
		await expect(scanner.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await expect(scanner.getByText(/already have/), 'said before Add').toHaveText(/in foil ×3\b.*×4\b/);
		const added = await addAndClose(scanner);

		expect([added.status(), new URL(added.url()).searchParams.get('foil')]).toEqual([201, '1']);
		expect(await added.json()).toMatchObject({ merged: true, card: { card_id: foil, count: 4 } });
		await expect
			.poll(() => grid(page))
			.toEqual(['Kor Outfitter | ZEN 21', 'Kor Outfitter, 4 copies | ZEN 21 | foil']);
		expect(rows(server).map((r) => [r.card_id, r.foil, r.count])).toEqual(
			[
				[foil, 1, 4],
				[plain, 0, 1],
			].sort(),
		);
	});

	test(`2b.cards.pair.add-then-foil-join at ${vp}: the foil Kor Outfitter, x4 after a scan added on this screen, switched to not foil joins the not foil card held: x5 in that card, and the detail follows it, showing its photo`, async ({
		server,
		open,
	}) => {
		const foil = await korOf(server, 3, true);
		const plain = await korOf(server, 1);
		const kor = await printing('zen', '21');
		const page = await open(server, vp);
		const added = await addAndClose(await reviewOf(page, 'single-zen-21.jpg', true));
		expect(await added.json()).toMatchObject({ merged: true, card: { card_id: foil, count: 4 } });
		const detail = await detailOf(page, 'Kor Outfitter, 4 copies');

		const reply = await switchFoil(detail, 'Foil');

		expect(reply.request().postDataJSON()).toEqual({ foil: false });
		expect(new URL(reply.url()).pathname).toBe(`/api/cards/${foil}`);
		expect((await reply.json()).card, 'the card held').toMatchObject({
			card_id: plain,
			foil: false,
			count: 5,
		});
		await expect(copiesOf(detail), 'the detail follows it').toHaveText('5');
		await expect(detail.getByRole('button', { name: 'Not foil' })).toHaveAttribute('aria-pressed', 'false');
		await press(detail.getByRole('button', { name: 'Your photo' }));
		const shown = detail.getByRole('img', { name: kor.name });
		await expect
			.poll(async () => new URL((await shown.getAttribute('src'))!, page.url()).pathname, 'its own photo')
			.toBe(`/scans/${plain}.jpg`);
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter, 5 copies | ZEN 21']);
		expect(rows(server).map((r) => [r.card_id, r.foil, r.count])).toEqual([[plain, 0, 5]]);
	});
}
