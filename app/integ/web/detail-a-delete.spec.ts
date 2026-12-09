import type { Page } from '@playwright/test';
import { addCard, importCards, photo, printing, rows, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// `delete.cancel` looks for something that must not happen after Cancel (a DELETE sent, the card gone).
// It takes the page's clock before Cancel and runs it out (runClockOut, README.md, "Where the expectation
// is that something does not happen") before it looks. What Cancel sets going: the detail goes back to its
// main view (CardDetail.tsx), drawn at once; no timer, no request, no animation. `delete.ask` looks for
// the same after each question it asks (nothing deleted): it takes the clock before the first "Delete from
// library" and runs it out before each look. What asking sets going: the question, drawn at once
// (CardDetail.tsx); Close closes the sheet; the scan and Add in between, whose answers the test waits
// for. None of it is on the README's list of what a turn does not wait for.

/**
 * A card's detail opened from its tile (by the name it is announced with), and "Delete from library"
 * pressed: the question, with Cancel and Delete beside it.
 */
async function askToDelete(page: Page, tile: string, name: string) {
	await press(page.locator('main').getByRole('button', { name: tile, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name })).toBeVisible();
	await press(detail.getByRole('button', { name: 'Delete from library' }));
	const cancel = detail.getByRole('button', { name: 'Cancel' });
	await expect(cancel).toBeVisible();
	const question = cancel.locator('..');
	await expect(question.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
	await expect(question, 'a question is asked').toContainText(/\?/);
	return { detail, cancel, question };
}

// The detail's Delete, Cancel and Close, and the scanner, exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.delete.ask at ${vp}: Delete from library asks first, beside Cancel and Delete, and deletes nothing; the question speaks of a photo only for a card that has one, also once a scan has given an imported card its photo`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const titan = await printing('m11', '146');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const [imported] = rows(server);
		await addCard(server, titan.scryfall_id);
		const stored = snapshot(server);
		const page = await open(server, vp);
		await page.clock.install();

		const before = await askToDelete(page, kor.name, kor.name);
		await expect(before.question, 'an imported card: no photo to speak of').not.toContainText(/photo/i);
		await press(before.detail.getByRole('button', { name: 'Close' }));
		await expect(before.detail).toBeHidden();
		const scanned = await askToDelete(page, titan.name, titan.name);
		await expect(scanned.question, 'a scanned card: its photo too').toContainText(/photo/i);
		await press(scanned.detail.getByRole('button', { name: 'Close' }));
		await expect(scanned.detail).toBeHidden();
		await runClockOut(page);
		expect(snapshot(server), 'nothing deleted').toEqual(stored);

		// A scan of the imported card, added: it joins that card and gives it its photo.
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
		const added = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		expect((await (await added).json()).card, 'the imported card, with a photo').toMatchObject({
			card_id: imported!.card_id,
			count: 2,
			has_photo: true,
		});
		await press(scanner.getByRole('button', { name: 'Close' }));
		await expect(scanner).toBeHidden();

		const after = await askToDelete(page, `${kor.name}, 2 copies`, kor.name);
		await expect(after.question, 'the imported card, now with its photo').toContainText(/photo/i);
		await runClockOut(page);
		expect(
			rows(server)
				.map((r) => r.card_id)
				.sort(),
			'nothing deleted',
		).toEqual(stored.rows.map((r) => r.card_id).sort());
	});

	test(`2b.cards.detail.delete.cancel at ${vp}: Cancel at the question deletes nothing: the question goes and the card's detail stays, Delete from library offered again`, async ({
		server,
		open,
	}) => {
		const wings = await printing('me2', '199');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Wings of Aesthir,me2,199\n');
		await addCard(server, (await printing('m11', '146')).scryfall_id);
		const stored = snapshot(server);
		const page = await open(server, vp);
		const deletes: string[] = [];
		page.on('request', (r) => {
			if (r.method() === 'DELETE') deletes.push(r.url());
		});
		const { detail, cancel } = await askToDelete(page, wings.name, wings.name);
		await page.clock.install();

		await press(cancel);

		await runClockOut(page);
		await expect(cancel).toBeHidden();
		await expect(
			detail.getByRole('button', { name: 'Delete from library' }),
			"the card's detail stays",
		).toBeVisible();
		expect(deletes).toEqual([]);
		expect(snapshot(server)).toEqual(stored);
		await expect(page.locator('main').getByRole('button', { name: wings.name, exact: true })).toBeVisible();
	});
}
