import type { Locator } from '@playwright/test';
import { addCard, importCards, printing, request, rows, type Server, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, type Fixtures, press, test, type Viewport } from '../harness/web.ts';

/**
 * Inferno Titan scanned (not foil, with its photo) beside an imported Kor Outfitter; Titan's detail open,
 * and the bodies of the PUT requests the page sends from now on.
 */
async function titanOpen(server: Server, open: Fixtures['open'], vp: Viewport) {
	const titan = await printing('m11', '146');
	const { card } = await addCard(server, titan.scryfall_id);
	await importCards(server, 'Count,Name,Edition,Collector Number\n2,Kor Outfitter,zen,21\n');
	const page = await open(server, vp);
	const puts: unknown[] = [];
	page.on('request', (r) => {
		if (r.method() === 'PUT') puts.push(r.postDataJSON());
	});
	await press(page.locator('main').getByRole('button', { name: titan.name, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name: titan.name })).toBeVisible();
	return { id: card.card_id, detail, puts };
}

/** Press, and wait for the server's answer to the PUT it sends. */
async function pressAndWait(target: Locator) {
	const answered = target.page().waitForResponse((r) => r.request().method() === 'PUT');
	await press(target);
	return answered;
}

// The foil switch exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.foil.on.free at ${vp}: the switch sends only {foil: true}; the same card comes back foil, with the count another device had raised; its photo stays and no other row changes`, async ({
		server,
		open,
	}) => {
		const { id, detail, puts } = await titanOpen(server, open, vp);
		// Another device adds a copy; this screen still shows one.
		await request(server, `/api/cards/${id}`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ count_change: 1 }),
		});
		const before = snapshot(server);

		const reply = await pressAndWait(detail.getByRole('button', { name: 'Not foil' }));

		expect(puts, 'the foil alone: no count').toEqual([{ foil: true }]);
		expect(reply.status()).toBe(200);
		expect((await reply.json()).card).toMatchObject({ card_id: id, foil: true, count: 2 });
		await expect(detail.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		const shown = detail
			.getByRole('button', { name: 'One more copy' })
			.locator('xpath=preceding-sibling::span[1]');
		await expect(shown, "the server's count").toHaveText('2');
		const after = snapshot(server);
		expect(after.rows.find((r) => r.card_id === id)).toMatchObject({ foil: 1, count: 2 });
		expect(
			after.rows.filter((r) => r.card_id !== id),
			'no other row changes',
		).toEqual(before.rows.filter((r) => r.card_id !== id));
		expect(after.photos, 'the photo stays').toEqual(before.photos);
	});

	test(`2b.cards.detail.foil.off.free at ${vp}: switched on and then off, the second press sends {foil: false}, answered 200; the row is not foil again`, async ({
		server,
		open,
	}) => {
		const { id, detail, puts } = await titanOpen(server, open, vp);
		await pressAndWait(detail.getByRole('button', { name: 'Not foil' }));
		expect(rows(server).find((r) => r.card_id === id)?.foil).toBe(1);

		const reply = await pressAndWait(detail.getByRole('button', { name: 'Foil', exact: true }));

		expect(puts).toEqual([{ foil: true }, { foil: false }]);
		expect(reply.status()).toBe(200);
		expect((await reply.json()).card).toMatchObject({ card_id: id, foil: false });
		expect(rows(server).find((r) => r.card_id === id)?.foil).toBe(0);
	});
}
