import type { Locator, Page, Response } from '@playwright/test';
import { addCard, type Printing, photo, printing, rows } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Kor Outfitter's two printings: Zendikar 21, and Game Night: Free-for-All 14 (a set name with a colon). */
const korPrintings = () => Promise.all([printing('zen', '21'), printing('gn3', '14')]);

/** The scanner opened, single-zen-21.jpg chosen, Add pressed and the scanner closed: the POST's answer. */
async function scanKorAndAdd(page: Page) {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
	await expect(scanner.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
	await expect(scanner.getByText(/already have/), 'that printing not held').toHaveCount(0);
	const sent = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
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

/** The tile showing `caption` (its set and number) pressed: the card's detail, once open. */
async function detailOf(page: Page, caption: string): Promise<Locator> {
	await press(page.locator('main .grid > button', { hasText: caption }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2 })).toBeVisible();
	return detail;
}

/** "Wrong card?" in the open detail and `pick` chosen among the results: the server's answer to the PUT. */
async function changePrinting(detail: Locator, pick: Printing) {
	await press(detail.getByRole('button', { name: 'Wrong card?' }));
	const sent = detail.page().waitForResponse((r) => r.request().method() === 'PUT');
	await press(
		detail
			.getByRole('listitem')
			.getByRole('button', { name: new RegExp(`\\b${pick.set_code} ${pick.collector_number}\\b`, 'i') }),
	);
	return sent;
}

/**
 * The printing a PUT sends: its id, the card's one reference to a printing (AGENTS.md: the set code and
 * collector number are labels derived from it).
 */
const printingSent = (reply: Response) =>
	(reply.request().postDataJSON() as { scryfall_id?: string }).scryfall_id;

/** The open detail's line naming the printing: set name, set code and number. */
const setLine = (p: Printing) =>
	new RegExp(
		`${p.set_name!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+${p.set_code}\\s+${p.collector_number}`,
		'i',
	);

// Choosing a photo, Add, a tile, "Wrong card?" and its search exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.pair.add-then-printing at ${vp}: Kor Outfitter scanned and added on this screen, then given GN3 14 (Game Night: Free-for-All) by "Wrong card?": that printing is sent for the card just added, which becomes GN3 14; ZEN 21 is no longer held`, async ({
		server,
		open,
	}) => {
		const [, gn3] = await korPrintings();
		const page = await open(server, vp);
		const added = await scanKorAndAdd(page);
		const id = new URL(added.url()).searchParams.get('card_id');
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter | ZEN 21']);
		const detail = await detailOf(page, 'ZEN 21');

		const reply = await changePrinting(detail, gn3);

		expect(printingSent(reply), 'GN3 14 sent').toBe(gn3.scryfall_id);
		expect(new URL(reply.url()).pathname, 'for the card just added').toBe(`/api/cards/${id}`);
		await expect(detail, 'the detail names the new printing').toContainText(setLine(gn3));
		await expect.poll(() => grid(page), 'ZEN 21 no longer held').toEqual(['Kor Outfitter | GN3 14']);
		expect(rows(server).map((r) => [r.card_id, r.scryfall_id])).toEqual([[id, gn3.scryfall_id]]);
	});

	test(`2b.cards.pair.printing-then-add at ${vp}: after Kor Outfitter is changed from ZEN 21 to GN3 14 on this screen, a scan of ZEN 21 says nothing of a card already held; Add makes a new ZEN 21 card`, async ({
		server,
		open,
	}) => {
		const [kor, gn3] = await korPrintings();
		const { card } = await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' });
		const page = await open(server, vp);
		const detail = await detailOf(page, 'ZEN 21');
		await changePrinting(detail, gn3);
		await press(detail.getByRole('button', { name: 'Close' }));
		await expect(detail).toBeHidden();

		const added = await scanKorAndAdd(page);

		const fresh = new URL(added.url()).searchParams.get('card_id');
		expect(added.status()).toBe(201);
		expect(await added.json()).toMatchObject({
			merged: false,
			card: { card_id: fresh, scryfall_id: kor.scryfall_id },
		});
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter | GN3 14', 'Kor Outfitter | ZEN 21']);
		expect(rows(server).map((r) => [r.card_id, r.scryfall_id])).toEqual(
			[
				[card.card_id, gn3.scryfall_id],
				[fresh, kor.scryfall_id],
			].sort(),
		);
	});

	test(`2b.cards.pair.add-then-printing-join at ${vp}: with Kor Outfitter GN3 14 held and ZEN 21 scanned and added on this screen, GN3 14 given ZEN 21 by "Wrong card?" joins the card just added: x2, and the detail follows it, showing its photo`, async ({
		server,
		open,
	}) => {
		const [kor, gn3] = await korPrintings();
		const { card } = await addCard(server, gn3.scryfall_id, { photo: 'single-zen-21.jpg' });
		const page = await open(server, vp);
		const added = await scanKorAndAdd(page);
		const fresh = new URL(added.url()).searchParams.get('card_id');
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter | GN3 14', 'Kor Outfitter | ZEN 21']);
		const detail = await detailOf(page, 'GN3 14');

		const reply = await changePrinting(detail, kor);

		expect(printingSent(reply), 'ZEN 21 sent').toBe(kor.scryfall_id);
		expect(new URL(reply.url()).pathname, 'for the card just added').toBe(`/api/cards/${card.card_id}`);
		expect((await reply.json()).card, 'the card just added').toMatchObject({ card_id: fresh, count: 2 });
		const copies = detail
			.getByRole('button', { name: 'One more copy' })
			.locator('xpath=preceding-sibling::span[1]');
		await expect(copies, 'the detail follows it').toHaveText('2');
		await expect(detail).toContainText(setLine(kor));
		await press(detail.getByRole('button', { name: 'Your photo' }));
		const shown = detail.getByRole('img', { name: kor.name });
		await expect
			.poll(async () => new URL((await shown.getAttribute('src'))!, page.url()).pathname, 'its own photo')
			.toBe(`/scans/${fresh}.jpg`);
		await expect.poll(() => grid(page)).toEqual(['Kor Outfitter, 2 copies | ZEN 21']);
		expect(rows(server).map((r) => [r.card_id, r.scryfall_id, r.count])).toEqual([
			[fresh, kor.scryfall_id, 2],
		]);
	});
}
