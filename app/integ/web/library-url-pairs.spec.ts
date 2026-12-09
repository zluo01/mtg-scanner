import type { Locator, Page } from '@playwright/test';
import { importCards, printing } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	press,
	ready,
	test,
	VIEWPORTS,
	type Viewport,
	viewportOf,
} from '../harness/web.ts';

/** From the index: an artist with a comma (Edward P. Beard, Jr., me2 199 and mmq 318), two rare cards. */
const CARDS = [
	'me2 199',
	'uds 22',
	'uds 29',
	'40k 193',
	'40k 153★',
	'mmq 318',
	'mmq 208',
	'zen 21',
	'5ed 446',
];
const LIBRARY = `Count,Name,Edition,Collector Number\n${CARDS.map((c) => `1,card,${c.replace(' ', ',')}`).join('\n')}\n`;
const BEARD = 'Edward P. Beard, Jr.';

/** The keys of the address and their values (decoded, as the app reads them). */
const address = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

/** The view a person sees: the search, the sort, the filter chips and the count. */
async function view(page: Page) {
	return {
		search: await page.getByPlaceholder('Search names and sets').inputValue(),
		sort: await page.getByRole('button', { name: /^Sort:/ }).getAttribute('aria-label'),
		chips: await page
			.getByRole('button', { name: /^Remove filter / })
			.evaluateAll((all) => all.map((c) => c.getAttribute('aria-label')).sort()),
		count: await page.locator('header .h-12 > span').textContent(),
	};
}

async function goTo(page: Page, path: string) {
	await page.goto(page.url().replace(/\/[^/]*$/, path));
	await ready(page);
}
async function search(page: Page, text: string) {
	await page.getByPlaceholder('Search names and sets').fill(text);
	await expect.poll(() => address(page).q ?? '', 'the search in the address').toBe(text);
}
async function sort(page: Page, name: string) {
	await press(page.getByRole('button', { name: /^Sort:/ }));
	await press(page.getByRole('dialog', { name: 'Sort cards' }).getByRole('button', { name, exact: true }));
	await expect(page.getByRole('button', { name: `Sort: ${name}` })).toBeVisible();
}
/** Something done in the filter sheet, which is then closed. */
async function inFilters(page: Page, act: (sheet: Locator) => Promise<void>) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await act(sheet);
	await press(sheet.getByRole('button', { name: 'Close' }));
	await expect(sheet).toBeHidden();
}
const tick = (artist: string) => (sheet: Locator) =>
	press(sheet.locator('label', { hasText: artist }).getByRole('checkbox'));
const chip = (name: string) => (sheet: Locator) => press(sheet.getByRole('button', { name, exact: true }));

/**
 * A step of a pair. Below 640 px the search field opens from the header's Search button and takes the
 * toolbar's place, Sort and Filters with it, until Cancel, which clears the search (the chips and Clear
 * all stay): there a search is made only as a pair's last step, or before one that needs no toolbar.
 */
type Step = { run: (page: Page) => Promise<void>; search?: true; toolbar?: true };
const narrow = (vp: Viewport) => VIEWPORTS[vp].viewport.width < 640;
const searchFor = (text: string): Step => ({
	search: true,
	run: async (page) => {
		if (narrow(viewportOf(page))) await press(page.getByRole('button', { name: 'Search', exact: true }));
		await search(page, text);
	},
});
/** Whether a person can make these steps in this order at this viewport. */
const possible = (vp: Viewport, steps: Step[]) =>
	!narrow(vp) || steps.every((step, i) => !step.toolbar || !steps.slice(0, i).some((s) => s.search));

// Searching, sorting and filtering exist at every viewport; below 640 px a search hides Sort and Filters.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.url.write-order at ${vp}: two changes of the view made in either order (search and sort, search and facet, sort and facet, two facets) leave both in the address under their short keys, and either address opens the same view${narrow(vp) ? ' (below 640 px a search comes after the other change)' : ''}`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const steps: Record<string, Step> = {
			search: searchFor('o'),
			sort: { toolbar: true, run: (page) => sort(page, 'Name') },
			artist: { toolbar: true, run: (page) => inFilters(page, tick(BEARD)) },
			white: { toolbar: true, run: (page) => inFilters(page, chip('White')) },
		};
		// The app escapes a comma inside a value (Phase 5, Library view).
		const pairs: [string, string, Record<string, string>][] = [
			['search', 'sort', { q: 'o', sort: 'name' }],
			['search', 'artist', { q: 'o', artist: 'Edward P. Beard%2C Jr.' }],
			['sort', 'artist', { sort: 'name', artist: 'Edward P. Beard%2C Jr.' }],
			['artist', 'white', { artist: 'Edward P. Beard%2C Jr.', color: 'W' }],
		];
		for (const [a, b, both] of pairs) {
			const urls: string[] = [];
			for (const order of [
				[a, b],
				[b, a],
			]) {
				if (
					!possible(
						vp,
						order.map((s) => steps[s]!),
					)
				)
					continue;
				await goTo(page, '/');
				for (const step of order) await steps[step]!.run(page);
				expect(address(page), order.join(' then ')).toEqual(both);
				urls.push(page.url());
			}
			if (urls.length < 2) continue;
			const views = [];
			for (const url of urls) {
				await page.goto(url);
				await ready(page);
				views.push(await view(page));
			}
			expect(views[1], `${a} and ${b}: the same view from either address`).toEqual(views[0]);
		}
	});

	test(`2b.library.url.pairs-clear at ${vp}: clearing the filters (Clear all, Reset) leaves the search and the sort, whichever comes first${narrow(vp) ? ' (below 640 px a search then Reset is not made: the open search field hides Filters)' : ''}`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const clearAll: Step = { run: (page) => press(page.getByRole('button', { name: 'Clear all' })) };
		const reset: Step = {
			toolbar: true,
			run: (page) => inFilters(page, (sheet) => press(sheet.getByRole('button', { name: 'Reset' }))),
		};
		const sortSet: Step = { toolbar: true, run: (page) => sort(page, 'Set') };
		const cases: [from: string, steps: Step[], ends: Record<string, string>][] = [
			['/?q=o&rarity=rare', [clearAll, searchFor('titan')], { q: 'titan' }],
			['/?q=o&rarity=rare', [searchFor('titan'), clearAll], { q: 'titan' }],
			['/?rarity=rare', [reset, searchFor('o')], { q: 'o' }],
			['/?rarity=rare', [searchFor('o'), reset], { q: 'o' }],
			['/?rarity=rare', [reset, sortSet], { sort: 'set' }],
			['/?rarity=rare', [sortSet, reset], { sort: 'set' }],
		];
		for (const [from, steps, ends] of cases) {
			if (!possible(vp, steps)) continue;
			await goTo(page, from);
			for (const step of steps) await step.run(page);
			await expect.poll(() => address(page), `from ${from}`).toEqual(ends);
		}
	});
}

// The empty state's two buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.url.pairs-empty-state at ${vp}: where a search and a filter leave nothing, Clear search clears only the search, and Clear filters only the filters, after which only Clear search is offered`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const rares: string[] = [];
		for (const c of CARDS) {
			const p = await printing(...(c.split(' ') as [string, string]));
			if (p.rarity === 'rare') rares.push(p.name);
		}
		const page = await open(server, vp, { path: '/?q=xyzzy&rarity=rare' });
		const main = page.locator('main');

		await press(main.getByRole('button', { name: 'Clear search' }));
		await expect.poll(() => address(page), 'Clear search').toEqual({ rarity: 'rare' });
		await expect
			.poll(async () => (await main.locator('.grid > button > p:first-of-type').allTextContents()).sort())
			.toEqual(rares.sort());
		await expect(page.locator('header .h-12 > span')).toHaveText(`${rares.length} of ${CARDS.length}`);

		await goTo(page, '/?q=xyzzy&rarity=rare');
		await press(main.getByRole('button', { name: 'Clear filters' }));
		await expect.poll(() => address(page), 'Clear filters').toEqual({ q: 'xyzzy' });
		await expect(
			main.getByRole('button', { name: 'Clear search' }),
			'still nothing: Clear search',
		).toBeVisible();
		await expect(main.getByRole('button', { name: 'Clear filters' }), 'and no Clear filters').toHaveCount(0);
		await expect(main.locator('.grid > button')).toHaveCount(0);
	});
}

// The search's Cancel exists only below 640 px: the phone.
test(`2b.library.url.pairs-phone-cancel at phone: Cancel clears only the search: a search and Cancel then Rare, or Rare then a search and Cancel, both leave the address with rarity=rare alone`, async ({
	server,
	open,
}) => {
	await importCards(server, LIBRARY);
	const page = await open(server, 'phone');
	const searchAndCancel = async () => {
		await press(page.getByRole('button', { name: 'Search', exact: true }));
		await search(page, 'o');
		await press(page.getByRole('button', { name: 'Cancel', exact: true }));
	};
	const rare = () => inFilters(page, chip('Rare'));
	for (const order of [
		[searchAndCancel, rare],
		[rare, searchAndCancel],
	]) {
		await goTo(page, '/');
		for (const step of order) await step();
		await expect.poll(() => address(page)).toEqual({ rarity: 'rare' });
	}
});
