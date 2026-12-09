import type { Locator } from '@playwright/test';
import { addCard, importCards, printing, rows, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Press, and wait for the server's answer to the PUT it sends. */
async function pressAndWait(target: Locator) {
	const answered = target.page().waitForResponse((r) => r.request().method() === 'PUT');
	await press(target);
	return answered;
}

// The foil switch exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.foil.join at ${vp}: a foil card switched to not foil joins the imported card already held: x4, the newest added date, the foil card's photo moved to it; the detail follows it`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
		const held = rows(server)[0]!;
		const { card: foil } = await addCard(server, kor.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' });
		const before = snapshot(server);
		const page = await open(server, vp);
		await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });

		const reply = await pressAndWait(detail.getByRole('button', { name: 'Foil', exact: true }));

		expect(reply.status()).toBe(200);
		expect((await reply.json()).card, 'the card already held').toMatchObject({
			card_id: held.card_id,
			count: 4,
		});
		expect(
			rows(server).map((r) => [r.card_id, r.foil, r.count, r.created_at]),
			'the newest added date',
		).toEqual([[held.card_id, 0, 4, foil.created_at]]);
		expect(snapshot(server).photos, "the foil card's photo, under the card it joined").toEqual({
			[`${held.card_id}.jpg`]: before.photos[`${foil.card_id}.jpg`],
		});
		// The detail is now that card's: its copies, not foil, and its photo.
		const shown = detail
			.getByRole('button', { name: 'One more copy' })
			.locator('xpath=preceding-sibling::span[1]');
		await expect(shown).toHaveText('4');
		await expect(detail.getByRole('button', { name: 'Not foil' })).toHaveAttribute('aria-pressed', 'false');
		await press(detail.getByRole('button', { name: 'Your photo' }));
		await expect
			.poll(
				async () =>
					new URL((await detail.getByRole('img', { name: kor.name }).getAttribute('src'))!, page.url())
						.pathname,
			)
			.toBe(`/scans/${held.card_id}.jpg`);
	});
}
