import type { Page } from '@playwright/test';
import { addCard, importCards, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, MOUSE_VIEWPORTS, press, runClockOut, test } from '../harness/web.ts';

// `open.photo-card` looks for something that must not happen when a tile opens a card (a request sent).
// It takes the page's clock before the press and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks. What the press sets going: the app
// selects the card and the detail's dialog opens with the card's art (App.tsx, CardDetail.tsx, Dialog.tsx);
// the card art is fetched from the art host, not /api/; no timer, and the opening animation is removed by
// reduced motion. None of it is on the README's list of what a turn does not wait for.

/** A card's tile, by the name it is announced with (", N copies" after it when it has more than one). */
const tile = (page: Page, label: string) =>
	page.locator('main').getByRole('button', { name: label, exact: true });
const detailOf = (page: Page) => page.getByRole('dialog', { name: 'Card details' });

// Opening a card from its tile exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.open.photo-card at ${vp}: a scanned card's tile opens its detail on the card, with the art/photo switch, set name and number, type line, rarity and mana value, artist, copies, foil, Wrong card? and Delete, sending nothing`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id);
		// A second card, newer, so first on the grid: the tile pressed must open its own card.
		await addCard(server, (await printing('zen', '21')).scryfall_id, { photo: 'single-zen-21.jpg' });
		const page = await open(server, vp);
		const sent: string[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).pathname.startsWith('/api/')) sent.push(`${r.method()} ${r.url()}`);
		});
		await page.clock.install();

		await press(tile(page, titan.name));

		await runClockOut(page);
		const detail = detailOf(page);
		await expect(detail.getByRole('heading', { level: 2, name: titan.name })).toBeVisible();
		const image = detail.getByRole('group', { name: 'Image' });
		await expect(image.getByRole('button', { name: 'Card art' })).toBeVisible();
		await expect(image.getByRole('button', { name: 'Your photo' })).toBeVisible();
		// What the index holds for the printing, not the app's wording around it.
		const { set_name, set_code, collector_number, rarity, mana_value } = titan;
		await expect(detail, 'set name, code and number').toContainText(
			new RegExp(`${set_name}\\s+${set_code}\\s+${collector_number}`, 'i'),
		);
		await expect(detail).toContainText(titan.type_line!);
		await expect(detail, 'rarity and mana value').toContainText(
			new RegExp(`${rarity}\\W+mana value ${mana_value}`, 'i'),
		);
		await expect(detail).toContainText(titan.artist!);
		await expect(detail.getByRole('button', { name: 'One fewer copy' })).toBeVisible();
		await expect(detail.getByRole('button', { name: 'One more copy' })).toBeVisible();
		await expect(detail).toContainText('Foil printing');
		await expect(detail.getByRole('button', { name: 'Not foil' })).toHaveAttribute('aria-pressed', 'false');
		await expect(detail.getByRole('button', { name: 'Wrong card?' })).toBeVisible();
		await expect(detail.getByRole('button', { name: 'Delete from library' })).toBeVisible();
		expect(sent, 'the library is already loaded: nothing is fetched').toEqual([]);
	});

	test(`2b.cards.detail.open.no-photo at ${vp}: an imported card (no photo) opens on the printing's art, with no art/photo switch, even with photos preferred`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
		// Photos preferred, so that the art is what the card has, not what the preference asks for.
		const page = await open(server, vp, { storage: { 'mtg-show-user-images': 'true' } });

		await press(tile(page, 'Kor Outfitter, 3 copies'));

		const detail = detailOf(page);
		await expect(detail.getByRole('heading', { level: 2, name: kor.name })).toBeVisible();
		const src = await detail.getByRole('img', { name: kor.name }).getAttribute('src');
		const art = new URL(src!, page.url());
		expect([art.host, art.pathname.split('/').at(-1)], "the printing's art").toEqual([
			'cards.scryfall.io',
			`${kor.scryfall_id}.jpg`,
		]);
		await expect(detail.getByRole('group', { name: 'Image' }), 'no art/photo switch').toHaveCount(0);
	});

	test(`2b.cards.detail.open.foil-card at ${vp}: a foil card with a photo opens with the foil switch on`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await addCard(server, kor.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' });
		const page = await open(server, vp);

		await press(tile(page, kor.name));

		const detail = detailOf(page);
		await expect(detail.getByRole('heading', { level: 2, name: kor.name })).toBeVisible();
		await expect(detail.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
	});

	test(`2b.cards.detail.open.foil-no-photo at ${vp}: an imported foil card opens with the foil switch on and no art/photo switch`, async ({
		server,
		open,
	}) => {
		const wings = await printing('me2', '199');
		await importCards(server, 'Count,Name,Edition,Collector Number,Foil\n1,Wings of Aesthir,me2,199,foil\n');
		const page = await open(server, vp);

		await press(tile(page, wings.name));

		const detail = detailOf(page);
		await expect(detail.getByRole('heading', { level: 2, name: wings.name })).toBeVisible();
		await expect(detail.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await expect(detail.getByRole('group', { name: 'Image' }), 'no art/photo switch').toHaveCount(0);
	});
}

// A key exists where a keyboard does: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.detail.open.keyboard at ${vp}: Enter on a focused tile opens the card's detail with the focus inside it, and Escape closes it: Enter on the tile opens it again`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id);
		const page = await open(server, vp);

		await tile(page, titan.name).focus();
		await page.keyboard.press('Enter');

		const detail = detailOf(page);
		const heading = detail.getByRole('heading', { level: 2, name: titan.name });
		await expect(heading).toBeVisible();
		await expect
			.poll(() => detail.evaluate((d) => d.contains(document.activeElement)), 'the focus in the sheet')
			.toBe(true);
		await page.keyboard.press('Escape');
		await expect(detail).toBeHidden();
		// Closed by the app, not only by the browser: the card opens again.
		await tile(page, titan.name).focus();
		await page.keyboard.press('Enter');
		await expect(heading, 'open again').toBeVisible();
	});
}
