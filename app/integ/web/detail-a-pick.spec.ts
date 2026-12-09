import type { Locator, Page } from '@playwright/test';
import { addCard, importCards, type Printing, printing, rows, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * The open detail's "Wrong card?", and the result row of `pick` in its search (found by its set code and
 * number); the bodies of the PUT requests the page sends from now on.
 */
async function resultOf(page: Page, pick: Printing) {
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await press(detail.getByRole('button', { name: 'Wrong card?' }));
	const puts: unknown[] = [];
	page.on('request', (r) => {
		if (r.method() === 'PUT') puts.push(r.postDataJSON());
	});
	const label = new RegExp(`\\b${pick.set_code} ${pick.collector_number}\\b`, 'i');
	return { detail, puts, result: detail.getByRole('listitem').getByRole('button', { name: label }) };
}

/** Press, and wait for the server's answer to the PUT it sends. */
async function pressAndWait(target: Locator) {
	const answered = target.page().waitForResponse((r) => r.request().method() === 'PUT');
	await press(target);
	return answered;
}

// The card search in the detail exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.wrong.pick.free at ${vp}: picking a printing not held (a set name with a colon) sends its id, name, set and number; the same card now names it and keeps its photo, and the detail shows it`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		// Archenemy: Nicol Bolas, a set name with a colon.
		const pick = await printing('e01', '53');
		const { card } = await addCard(server, titan.scryfall_id);
		const before = snapshot(server);
		const page = await open(server, vp);
		await press(page.locator('main').getByRole('button', { name: titan.name, exact: true }));
		const { detail, puts, result } = await resultOf(page, pick);

		const reply = await pressAndWait(result);

		const { scryfall_id, name, set_code, collector_number } = pick;
		expect(puts, 'the printing, and nothing else').toEqual([
			{ scryfall_id, name, set_code, collector_number },
		]);
		expect(reply.status()).toBe(200);
		expect((await reply.json()).card, 'the same card, its attributes those of the pick').toMatchObject({
			card_id: card.card_id,
			scryfall_id,
			set_name: pick.set_name,
			artist: pick.artist,
		});
		expect(
			rows(server).map((r) => [r.card_id, r.scryfall_id, r.name, r.set_code, r.collector_number]),
		).toEqual([[card.card_id, scryfall_id, name, set_code, collector_number]]);
		expect(snapshot(server).photos, 'the photo stays').toEqual(before.photos);
		await expect(detail.getByRole('heading', { level: 2, name: titan.name })).toBeVisible();
		await expect(detail, 'the detail shows the new printing').toContainText(
			new RegExp(`${pick.set_name}\\s+${set_code}\\s+${collector_number}`, 'i'),
		);
	});

	test(`2b.cards.detail.wrong.pick.owned at ${vp}: picking a printing already held joins that card: x2, the newest added date, the photo moved to it; the detail follows it`, async ({
		server,
		open,
	}) => {
		const c13 = await printing('c13', '114');
		const blc = await printing('blc', '198');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Inferno Titan,blc,198\n');
		const held = rows(server)[0]!;
		const { card } = await addCard(server, c13.scryfall_id);
		const before = snapshot(server);
		const page = await open(server, vp);
		await press(page.locator('main .grid > button', { hasText: /C13 114/i }));
		const { detail, result } = await resultOf(page, blc);

		const reply = await pressAndWait(result);

		expect(reply.status()).toBe(200);
		expect((await reply.json()).card, 'the card already held').toMatchObject({
			card_id: held.card_id,
			count: 2,
		});
		expect(
			rows(server).map((r) => [r.card_id, r.scryfall_id, r.count, r.created_at]),
			'the newest added date',
		).toEqual([[held.card_id, blc.scryfall_id, 2, card.created_at]]);
		expect(snapshot(server).photos, 'the photo, under the card it joined').toEqual({
			[`${held.card_id}.jpg`]: before.photos[`${card.card_id}.jpg`],
		});
		await expect(detail, 'the detail follows it').toContainText(
			new RegExp(`${blc.set_name}\\s+${blc.set_code}\\s+${blc.collector_number}`, 'i'),
		);
		const shown = detail
			.getByRole('button', { name: 'One more copy' })
			.locator('xpath=preceding-sibling::span[1]');
		await expect(shown).toHaveText('2');
	});
}
