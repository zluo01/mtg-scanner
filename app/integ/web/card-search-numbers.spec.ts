import type { Locator } from '@playwright/test';
import { importCards, indexOf, printing, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, type Fixtures, press, test, type Viewport } from '../harness/web.ts';

/**
 * Wings of Aesthir in the library, its detail open, "Wrong card?" pressed and the search for its name answered:
 * the card search, its list holding none of the printings typed below.
 */
async function searchOpen(server: Server, open: Fixtures['open'], vp: Viewport) {
	const wings = await printing('me2', '199');
	await importCards(server, `Count,Name,Edition,Collector Number\n1,${wings.name},me2,199\n`);
	const page = await open(server, vp);
	await press(page.locator('main').getByRole('button', { name: wings.name, exact: true }));
	const sheet = page.getByRole('dialog', { name: 'Card details' });
	await press(sheet.getByRole('button', { name: 'Wrong card?' }));
	await expect(sheet.getByRole('listitem').first()).toBeVisible();
	return { page, sheet, field: sheet.getByRole('searchbox') };
}

/** The list as a person reads it, a row as "name | SET NUMBER" (the artist after the dash left out). */
const listed = (sheet: Locator) =>
	sheet
		.locator('li button')
		.evaluateAll((rows) =>
			rows.map((row) =>
				[...row.querySelectorAll('p')]
					.map((p) => (p.textContent ?? '').replace(/\s+/g, ' ').trim().split(' — ')[0])
					.join(' | '),
			),
		);

/** A printing of the index as the list shows it. */
const row = async (set: string, number: string) =>
	`${(await printing(set, number)).name} | ${set.toUpperCase()} ${number}`;

// Typing into the card search exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.search.setnum.partial at ${vp}: "neo 17" lists NEO 17 first, then NEO 170 to 179 in number order`, async ({
		server,
		open,
	}) => {
		const numbers = ['17', ...Array.from({ length: 10 }, (_, i) => `17${i}`)];
		const expected = await Promise.all(numbers.map((n) => row('neo', n)));
		const { sheet, field } = await searchOpen(server, open, vp);

		await field.fill('neo 17');

		await expect.poll(async () => (await listed(sheet)).slice(0, expected.length)).toEqual(expected);
	});

	test(`2b.cards.search.setnum.star at ${vp}: "9ed 213★" (a number with a star) lists Rogue Kavu 9ED 213★ first, and not 9ED 213`, async ({
		server,
		open,
	}) => {
		const star = await row('9ed', '213★');
		const { page, sheet, field } = await searchOpen(server, open, vp);
		const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === '9ed 213★');

		await field.fill('9ed 213★');

		await answered;
		await expect.poll(async () => (await listed(sheet))[0]).toEqual(star);
		expect(await listed(sheet), 'the number without its star').not.toContain(await row('9ed', '213'));
	});

	test(`2b.cards.search.setnum.hyphenated-number at ${vp}: "plst tsp-157" (a number with its own hyphen) lists Fury Sliver PLST TSP-157 first`, async ({
		server,
		open,
	}) => {
		const fury = await row('plst', 'TSP-157');
		const { sheet, field } = await searchOpen(server, open, vp);

		await field.fill('plst tsp-157');

		await expect.poll(async () => (await listed(sheet))[0]).toEqual(fury);
	});

	test(`2b.cards.search.setnum.letter at ${vp}: "snc a-123" (a number with a letter) lists the printing numbered A-123 in SNC first`, async ({
		server,
		open,
	}) => {
		const soloist = await row('snc', 'A-123');
		const { sheet, field } = await searchOpen(server, open, vp);

		await field.fill('snc a-123');

		await expect.poll(async () => (await listed(sheet))[0]).toEqual(soloist);
	});

	test(`2b.cards.search.setnum.unknown-number at ${vp}: "m11 999" lists nothing, since no M11 number begins with 999 and no name has both words; once answered the sheet says No printings found for “m11 999”`, async ({
		server,
		open,
	}) => {
		const { rows } = await indexOf();
		expect(rows.filter((r) => r.set_code === 'm11' && r.collector_number.startsWith('999'))).toEqual([]);
		expect(rows.filter((r) => /\bm11\b/i.test(r.name) && /\b999\b/.test(r.name))).toEqual([]);
		const { page, sheet, field } = await searchOpen(server, open, vp);
		const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'm11 999');

		// Typed over the card's name, whose printings are listed.
		await field.fill('m11 999');

		await answered;
		await expect(sheet.getByText(/No printings found for “m11 999”/)).toBeVisible();
		await expect(sheet.getByRole('listitem')).toHaveCount(0);
	});
}
