import { addCard, importCards, library, photo, printing, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, type Fixtures, press, test, type Viewport } from '../harness/web.ts';

/**
 * Kor Outfitter x2 imported as added in 2020 and Inferno Titan in 2021, then Kor Outfitter in foil
 * scanned now (with its photo); the app opened on it, Recently added (the default order).
 */
async function seeded(server: Server, open: Fixtures['open'], vp: Viewport) {
	const kor = await printing('zen', '21');
	await importCards(
		server,
		'Count,Name,Edition,Collector Number,Foil,Last Modified\n' +
			'2,Kor Outfitter,zen,21,,2020-01-01 10:00:00.000000\n' +
			'1,Inferno Titan,m11,146,,2021-01-01 10:00:00.000000\n',
	);
	await addCard(server, kor.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' });
	const page = await open(server, vp);
	return { kor, page, detail: page.getByRole('dialog', { name: 'Card details' }) };
}

/** A card of `/api/library` by printing and foil. */
async function held(server: Server, scryfallId: string, foil: boolean) {
	return (await library(server)).find((c) => c.scryfall_id === scryfallId && c.foil === foil);
}

// The card detail's controls, and a scan's Add, exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.dates.count at ${vp}: One more copy on a card added in 2020 changes its count and not its added date`, async ({
		server,
		open,
	}) => {
		const { kor, page, detail } = await seeded(server, open, vp);
		const before = (await held(server, kor.scryfall_id, false))!;
		await press(page.locator('main').getByRole('button', { name: `${kor.name}, 2 copies`, exact: true }));
		const answered = page.waitForResponse((r) => r.request().method() === 'PUT');

		await press(detail.getByRole('button', { name: 'One more copy' }));

		await answered;
		const after = (await held(server, kor.scryfall_id, false))!;
		expect([after.card_id, after.count, after.created_at], 'one more copy, added when it was').toEqual([
			before.card_id,
			3,
			before.created_at,
		]);
	});

	test(`2b.cards.dates.fold at ${vp}: the foil card added now, turned not foil, folds into the card of 2020 that holds not foil: that card keeps its id, gains the copy and the newer added date, and comes first in Recently added`, async ({
		server,
		open,
	}) => {
		const { kor, page, detail } = await seeded(server, open, vp);
		const holder = (await held(server, kor.scryfall_id, false))!;
		const folded = (await held(server, kor.scryfall_id, true))!;
		await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));
		const answered = page.waitForResponse((r) => r.request().method() === 'PUT');

		await press(detail.getByRole('button', { name: 'Foil', exact: true }));

		await answered;
		expect(
			(await library(server))
				.filter((c) => c.name === kor.name)
				.map((c) => [c.card_id, c.foil, c.count, c.created_at]),
			'one Kor Outfitter: the holder, with every copy and the newer added date',
		).toEqual([[holder.card_id, false, 3, folded.created_at]]);
		await press(detail.getByRole('button', { name: 'Close' }));
		await expect(page.locator('main .grid > button').first(), 'first in Recently added').toHaveAttribute(
			'aria-label',
			`${kor.name}, 3 copies`,
		);
	});

	test(`2b.cards.dates.add-owned at ${vp}: a scan of Inferno Titan, owned since 2021, added: the owned card gains the copy and takes the date of the add, and comes first in Recently added`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await importCards(
			server,
			'Count,Name,Edition,Collector Number,Foil,Last Modified\n' +
				'1,Inferno Titan,m11,146,,2021-01-01 10:00:00.000000\n' +
				'1,Kor Outfitter,zen,21,,2022-01-01 10:00:00.000000\n',
		);
		const owner = (await held(server, titan.scryfall_id, false))!;
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const sheet = page.getByRole('dialog', { name: 'Scan cards' });
		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await expect(sheet.getByRole('heading', { level: 2, name: 'Match found' })).toBeVisible();
		const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		const pressed = new Date().toISOString();

		await press(sheet.getByRole('button', { name: 'Add', exact: true }));

		expect((await answered).status()).toBe(201);
		const after = (await held(server, titan.scryfall_id, false))!;
		expect([after.card_id, after.count], 'the owned card, one more copy').toEqual([owner.card_id, 2]);
		expect(after.created_at >= pressed, `added at the add (${after.created_at}, pressed ${pressed})`).toBe(
			true,
		);
		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(page.locator('main .grid > button').first(), 'first in Recently added').toHaveAttribute(
			'aria-label',
			`${titan.name}, 2 copies`,
		);
	});
}
