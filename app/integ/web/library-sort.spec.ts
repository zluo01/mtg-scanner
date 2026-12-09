import type { Page } from '@playwright/test';
import { importCards, type Printing, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * Twelve cards of eight sets, three of them Zendikar and three Magic 2011; every rarity; mana values
 * from 0 to 10 (Little Girl's is 0.5). Each was added at a moment of its own ("Last Modified"), in an
 * order that is neither the names' nor the sets'.
 */
const LIBRARY = `Count,Name,Edition,Collector Number,Last Modified
1,Kor Outfitter,zen,21,2026-01-01 10:00:00
1,Frost Titan,m11,55,2026-01-02 10:00:00
1,Black Lotus,vma,4,2026-01-03 10:00:00
1,Arid Mesa,zen,211,2026-01-04 10:00:00
1,Little Girl,unh,16,2026-01-05 10:00:00
1,Pacifism,m11,23,2026-01-06 10:00:00
1,"Kozilek, Butcher of Truth",roe,6,2026-01-07 10:00:00
1,Abu Ja'far,arn,1,2026-01-08 10:00:00
1,Lotus Cobra,zen,168,2026-01-09 10:00:00
1,Hamletback Goliath,m13,136,2026-01-10 10:00:00
1,Inferno Titan,m11,146,2026-01-11 10:00:00
1,Force of Will,mp2,14,2026-01-12 10:00:00
`;
/** The library's printings, by "set number" as the CSV gives them. */
const PRINTINGS = LIBRARY.trim()
	.split('\n')
	.slice(1)
	.map((line) => line.split(',').slice(-3, -1) as [string, string]);

/** Rarest first, in Scryfall's order (Phase 5, Library view). */
const RARITY_ORDER = ['bonus', 'mythic', 'special', 'rare', 'uncommon', 'common'];

/** The tiles in grid order: the card's name, and its printing in the index, found by the tile's set and number. */
async function tiles(page: Page): Promise<{ name: string; printing: Printing }[]> {
	const shown = await page
		.locator('main .grid > button')
		.evaluateAll((buttons) =>
			buttons.map((b) => [...b.querySelectorAll('p')].map((p) => (p.textContent ?? '').trim())),
		);
	return Promise.all(
		shown.map(async ([name, label]) => {
			const [set, number] = label!.split(/\s+/) as [string, string];
			return { name: name!, printing: await printing(set, number) };
		}),
	);
}

/** One tap on an option of the sort sheet: the sheet closes and the toolbar names the order. */
async function sortBy(page: Page, label: string) {
	await press(page.getByRole('button', { name: /^Sort:/ }));
	const sheet = page.getByRole('dialog', { name: 'Sort cards' });
	await press(sheet.getByRole('button', { name: label, exact: true }));
	await expect(sheet, 'one tap closes the sheet').toBeHidden();
	await expect(page.getByRole('button', { name: /^Sort:/ }), 'the toolbar names the order').toHaveText(label);
}

// The sort sheet's options exist at every viewport: a tap at the phone and the tablet, a click elsewhere.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.sort.name at ${vp}: one tap on Name closes the sheet, the toolbar says Name, and the grid runs by name`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await sortBy(page, 'Name');
		await expect
			.poll(async () => (await tiles(page)).map((t) => t.name))
			.toEqual([
				"Abu Ja'far",
				'Arid Mesa',
				'Black Lotus',
				'Force of Will',
				'Frost Titan',
				'Hamletback Goliath',
				'Inferno Titan',
				'Kor Outfitter',
				'Kozilek, Butcher of Truth',
				'Little Girl',
				'Lotus Cobra',
				'Pacifism',
			]);
	});

	test(`2b.library.sort.set at ${vp}: one tap on Set closes the sheet, the toolbar says Set, the address carries a sort, and the tiles of each set sit together`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await sortBy(page, 'Set');
		expect(new URL(page.url()).searchParams.has('sort'), 'a sort key in the address').toBe(true);
		// A set that the grid shows in two places, apart: none.
		await expect
			.poll(async () => {
				const sets = (await tiles(page)).map((t) => t.printing.set_code);
				const runs = sets.filter((s, i) => s !== sets[i - 1]);
				return runs.filter((s, i) => runs.indexOf(s) !== i);
			}, 'sets split apart')
			.toEqual([]);
	});

	test(`2b.library.sort.release at ${vp}: one tap on Newest set closes the sheet, the toolbar says Newest set, and the grid runs from the newest set's release to the oldest`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const released = await Promise.all(PRINTINGS.map(async ([s, n]) => (await printing(s, n)).released_at!));
		await sortBy(page, 'Newest set');
		await expect
			.poll(async () => (await tiles(page)).map((t) => t.printing.released_at))
			.toEqual(released.sort().reverse());
	});

	test(`2b.library.sort.mana at ${vp}: one tap on Mana value closes the sheet, the toolbar says Mana value, and the mana values run one way`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const rising = (
			await Promise.all(PRINTINGS.map(async ([s, n]) => (await printing(s, n)).mana_value!))
		).sort((a, b) => a - b);
		await sortBy(page, 'Mana value');
		// Which way it runs is not stated (Phase 6, open decisions, the stated part of the route).
		await expect
			.poll(async () => {
				const shown = (await tiles(page)).map((t) => t.printing.mana_value!);
				const oneWay = [rising, [...rising].reverse()].some((o) => o.join() === shown.join());
				return oneWay ? 'one way' : shown.join(', ');
			})
			.toBe('one way');
	});

	test(`2b.library.sort.rarity at ${vp}: one tap on Rarity closes the sheet, the toolbar says Rarity, and the grid runs rarest first: bonus, mythic, special, rare, uncommon, common`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const rarities = await Promise.all(PRINTINGS.map(async ([s, n]) => (await printing(s, n)).rarity!));
		await sortBy(page, 'Rarity');
		await expect
			.poll(async () => (await tiles(page)).map((t) => t.printing.rarity))
			.toEqual(rarities.sort((a, b) => RARITY_ORDER.indexOf(a) - RARITY_ORDER.indexOf(b)));
	});

	test(`2b.library.sort.date at ${vp}: from Rarity, one tap on Recently added closes the sheet, the toolbar says Recently added, and the grid runs from the newest added to the oldest`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?sort=rarity' });
		await sortBy(page, 'Recently added');
		await expect
			.poll(async () => (await tiles(page)).map((t) => t.name))
			.toEqual([
				'Force of Will',
				'Inferno Titan',
				'Hamletback Goliath',
				'Lotus Cobra',
				"Abu Ja'far",
				'Kozilek, Butcher of Truth',
				'Pacifism',
				'Little Girl',
				'Arid Mesa',
				'Black Lotus',
				'Frost Titan',
				'Kor Outfitter',
			]);
	});
}
