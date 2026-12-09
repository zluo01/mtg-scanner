import type { Page } from '@playwright/test';
import { addCard, importCards, indexOf, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// `load.slow` looks for something that must not be shown while the library loads ("No cards yet"). It
// takes the page's clock before the reload and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks. What the reload sets going: the app
// starts, draws the header and asks for the library, whose answer the test holds until after the look
// on purpose (the look is at what the page shows while it waits); no timer and no animation of the
// header. None of the rest is on the README's list of what a turn does not wait for.

/** Every tile as a person reads it: name, set and number, then its count and foil badges. */
const tiles = (page: Page) =>
	page
		.locator('main .grid > button')
		.evaluateAll((all) =>
			all.map((tile) => [
				...[...tile.querySelectorAll('p')].map((p) => (p.textContent ?? '').replace(/\s+/g, ' ').trim()),
				...[...tile.querySelectorAll('span')].map((s) => (s.textContent ?? '').trim()),
			]),
		);

/**
 * 45 printings of Magic 2011, in the index's order, added one a day (Last Modified); counts 1 to 4,
 * every fifth one foil. Enough cards to scroll at every viewport.
 */
async function many() {
	const m11 = (await indexOf()).rows.filter((r) => r.set_code === 'm11' && r.lang === 'en').slice(0, 45);
	return m11.map((p, i) => ({
		name: p.name,
		number: p.collector_number,
		count: (i % 4) + 1,
		foil: i % 5 === 0,
		modified: `2026-01-${String(1 + Math.floor(i / 2)).padStart(2, '0')} ${i % 2 ? '18' : '06'}:00:00`,
	}));
}
const csvOf = (cards: Awaited<ReturnType<typeof many>>) =>
	`Count,Name,Edition,Collector Number,Foil,Last Modified\n${cards
		.map((c) => `${c.count},"${c.name}",m11,${c.number},${c.foil ? 'foil' : ''},${c.modified}`)
		.join('\n')}\n`;

// Opening the app exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.load.one-card at ${vp}: a library of one card shows that card, and the filter sheet lists its one set and its one artist, each with its count, and no find box`, async ({
		server,
		open,
	}) => {
		const wings = await printing('me2', '199');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Wings of Aesthir,me2,199\n');
		const page = await open(server, vp);
		expect(await tiles(page), 'the one card').toEqual([[wings.name, 'ME2 199']]);

		await press(page.getByRole('button', { name: /^Filters/ }));
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		// Each row's name (its first text) and its count (its last).
		const rows = (heading: string) =>
			sheet
				.locator('section', { has: page.getByRole('heading', { name: heading, exact: true }) })
				.locator('label')
				.evaluateAll((labels) =>
					labels.map((l) => {
						const texts = [...l.querySelectorAll('span')].map((s) => (s.textContent ?? '').trim());
						return [texts[0], texts.at(-1)];
					}),
				);
		expect(await rows('Set'), 'its set and its count').toEqual([[wings.set_name!, '1']]);
		expect(await rows('Artist'), 'its artist and the count').toEqual([[wings.artist!, '1']]);
		await expect(sheet.getByRole('searchbox'), 'no find box').toHaveCount(0);
	});

	test(`2b.library.load.many at ${vp}: a library of 47 cards shows every card, recently added first, each with its count and foil badges`, async ({
		server,
		open,
	}) => {
		const cards = await many();
		await importCards(server, csvOf(cards));
		// Two scanned cards, added after the import: the newest two.
		const [bolt, elves] = [await printing('2ed', '162'), await printing('2ed', '211')];
		await addCard(server, bolt.scryfall_id);
		await addCard(server, elves.scryfall_id, { photo: 'single-zen-21.jpg' });

		const page = await open(server, vp);

		const badges = (c: (typeof cards)[number]) => [
			...(c.count > 1 ? [`×${c.count}`] : []),
			...(c.foil ? ['Foil'] : []),
		];
		const expected = [
			[elves.name, '2ED 211'],
			[bolt.name, '2ED 162'],
			...cards.reverse().map((c) => [c.name, `M11 ${c.number}`, ...badges(c)]),
		];
		await expect.poll(() => tiles(page), 'every card, newest first').toEqual(expected);
	});

	test(`2b.library.load.slow at ${vp}: while the library has not answered, the toolbar does not read "No cards yet"; once it has, /?rarity=rare counts and shows the rare cards`, async ({
		server,
		open,
	}) => {
		const cards = await many();
		await importCards(server, csvOf(cards));
		const rares: string[] = [];
		for (const c of cards) if ((await printing('m11', c.number)).rarity === 'rare') rares.push(c.name);
		const page = await open(server, vp, { path: '/?rarity=rare' });

		// The library's answer held back until the toolbar has been read.
		let answer!: () => void;
		const held = new Promise<void>((resolve) => {
			answer = resolve;
		});
		await page.route('**/api/library', async (route) => {
			await held;
			await route.continue();
		});
		const asked = page.waitForRequest('**/api/library');
		await page.clock.install();
		await page.reload();
		await asked;
		await expect(page.getByRole('heading', { level: 1, name: 'MTG Scanner' })).toBeVisible();
		await runClockOut(page);
		const count = page.locator('header .h-12 > span');
		await expect(count, 'not "No cards yet" while the library loads').not.toHaveText('No cards yet');

		answer();
		await expect(count).toHaveText(`${rares.length} of ${cards.length}`);
		expect((await tiles(page)).map(([name]) => name).sort()).toEqual(rares.sort());
	});
}
