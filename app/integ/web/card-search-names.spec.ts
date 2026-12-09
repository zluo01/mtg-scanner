import type { Locator } from '@playwright/test';
import { importCards, indexOf, printing, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, type Fixtures, press, test, type Viewport } from '../harness/web.ts';

/**
 * Wings of Aesthir in the library, its detail open, "Wrong card?" pressed and the search for its name answered:
 * the card search, its list holding none of the names typed below.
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

/**
 * Every printing of the index with a row whose name passes `named`, once, as the list shows it: under the
 * first row the index holds for it (`search.ts`: each printing once, ruling 15).
 */
async function printingsWhere(named: (name: string) => boolean): Promise<string[]> {
	const { rows, byId } = await indexOf();
	const ids = new Set(rows.filter((r) => named(r.name)).map((r) => r.scryfall_id));
	return [...ids].map((id) => {
		const first = byId.get(id)![0]!;
		return `${first.name} | ${first.set_code.toUpperCase()} ${first.collector_number}`;
	});
}

const sorted = (rows: string[]) => [...rows].sort();

// Typing into the card search exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.search.name.full at ${vp}: "inferno titan" lists every printing named Inferno Titan, each once, and nothing else`, async ({
		server,
		open,
	}) => {
		const titan = await printingsWhere((name) => name === 'Inferno Titan');
		const { sheet, field } = await searchOpen(server, open, vp);

		await field.fill('inferno titan');

		// No other name of the index holds both words.
		await expect.poll(async () => sorted(await listed(sheet))).toEqual(sorted(titan));
	});

	test(`2b.cards.search.name.part at ${vp}: "outfit" lists every printing whose name has a word beginning with it, each once, those whose name begins with it first`, async ({
		server,
		open,
	}) => {
		// The index holds "outfit" only at the start of a word: Outfitted Jouster, Kor Outfitter and others.
		const outfit = await printingsWhere((name) => name.toLowerCase().includes('outfit'));
		const { sheet, field } = await searchOpen(server, open, vp);

		await field.fill('outfit');

		await expect.poll(async () => sorted(await listed(sheet))).toEqual(sorted(outfit));
		// Closest first (ruling 14): a name whose first word begins with "outfit" before one whose later word does.
		const begins = (await listed(sheet)).map((row) => row.toLowerCase().startsWith('outfit'));
		expect(begins, 'a name beginning with "outfit" is listed').toContain(true);
		expect(begins, 'and one with it in a later word').toContain(false);
		expect(begins.lastIndexOf(true), 'the names beginning with "outfit" first').toBeLessThan(
			begins.indexOf(false),
		);
	});

	test(`2b.cards.search.name.case at ${vp}: "KOR OUTFITTER" lists what "kor outfitter" lists: every printing of Kor Outfitter`, async ({
		server,
		open,
	}) => {
		const kor = await printingsWhere((name) => name === 'Kor Outfitter');
		const { page, sheet, field } = await searchOpen(server, open, vp);

		await field.fill('KOR OUTFITTER');

		await expect.poll(async () => sorted(await listed(sheet))).toEqual(sorted(kor));
		const shown = await listed(sheet);
		// The same text in lower case, as the page asks for it: the same answer, in the same order.
		const lower = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'kor outfitter');
		await field.fill('kor outfitter');
		const answer: { name: string; set_code: string; collector_number: string }[] = (
			await (await lower).json()
		).cards;
		expect(shown).toEqual(answer.map((c) => `${c.name} | ${c.set_code.toUpperCase()} ${c.collector_number}`));
	});

	test(`2b.cards.search.name.ampersand at ${vp}: "minsc & boo" is sent with its & encoded and lists every printing of Minsc & Boo, Timeless Heroes first, each once`, async ({
		server,
		open,
	}) => {
		const minsc = await printingsWhere((name) => name === 'Minsc & Boo, Timeless Heroes');
		const { page, sheet, field } = await searchOpen(server, open, vp);
		const sent = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/search');

		await field.fill('minsc & boo');

		const url = new URL((await sent).url());
		expect(url.search, 'the & encoded').toContain('%26');
		expect(url.searchParams.get('q')).toBe('minsc & boo');
		await expect
			.poll(async () => sorted((await listed(sheet)).slice(0, minsc.length)))
			.toEqual(sorted(minsc));
	});
}
