import type { Page } from '@playwright/test';
import { addCard, importCards, indexOf, library, printing, request, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test, type Viewport } from '../harness/web.ts';

// Two tests look for something that must not happen: `visibility` (no load while the tab is hidden) and
// `load-fails` (no notice, nothing thrown, the screen as it was). Each takes the page's clock before the
// action and runs it out (runClockOut, README.md, "Where the expectation is that something does not
// happen") before it looks. What the action sets going: the app's `visibilitychange` or `focus` listener
// starts a library load at once (lib/library.ts); its answer, or its failure, is handled in promise
// callbacks, which `back()` waits for, and Solid then changes the tiles in place; no timer and no
// animation. None of it is on the README's list of what a turn does not wait for.

/**
 * Coming back to the app's tab (Phase 6, decision 24). `back()` is a real return: the window's focus
 * moves to another tab and back, with Playwright's focus emulation switched off once the app has
 * loaded (before that, no `blur` or `focus` ever fires). The page counts the library's loads: started
 * (in the very event that starts one) and handled (a task after the app has read the answer, by any of
 * the body's readers, or after the request failed). That task is the page's own timer, taken here, so
 * that a test that installs the page's clock afterwards still counts.
 */
type Seen = { started: number; handled: number; blurs: number; focuses: number };
async function returnable(page: Page) {
	await page.evaluate(() => {
		const seen: Seen = { started: 0, handled: 0, blurs: 0, focuses: 0 };
		Object.assign(window, { seen });
		const later = setTimeout.bind(window);
		const fetch = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			if (new URL(String(input), location.href).pathname !== '/api/library') return fetch(input, init);
			seen.started++;
			let counted = false;
			const handled = () => {
				if (counted) return;
				counted = true;
				later(() => seen.handled++);
			};
			try {
				const res = await fetch(input, init);
				const body = res as unknown as Record<string, () => Promise<unknown>>;
				for (const reader of ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']) {
					const read = body[reader]?.bind(res);
					if (read) body[reader] = () => read().finally(handled);
				}
				return res;
			} catch (err) {
				handled();
				throw err;
			}
		};
		addEventListener('blur', () => seen.blurs++);
		addEventListener('focus', () => seen.focuses++);
	});
	const seen = () => page.evaluate(() => (window as unknown as { seen: Seen }).seen);
	const handled = () => expect.poll(async () => ((s) => s.handled === s.started)(await seen())).toBe(true);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
	const other = await page.context().newPage();
	await page.bringToFront();
	await expect.poll(async () => (await seen()).focuses, 'the app has the focus').toBe(1);
	await handled();
	return {
		seen,
		/** A real return; the number of loads it started, once they are handled. */
		async back() {
			const before = await seen();
			await other.bringToFront();
			await expect.poll(async () => (await seen()).blurs).toBe(before.blurs + 1);
			await page.bringToFront();
			await expect.poll(async () => (await seen()).focuses).toBe(before.focuses + 1);
			const started = (await seen()).started - before.started;
			await handled();
			return started;
		},
	};
}

/** The judge's eleven cards, Inferno Titan at ×2, and Kor Outfitter scanned with its photo. */
async function seed(server: Server) {
	await importCards(
		server,
		`Count,Name,Edition,Collector Number
2,Inferno Titan,m11,146
1,Azusa's Many Journeys,neo,172
1,Wings of Aesthir,me2,199
1,Lightning Bolt,2ed,162
1,Llanowar Elves,2ed,211
1,Karn Scion of Urza,dom,1
1,Karn the Great Creator,war,1
1,Acclaimed Contender,eld,1
1,Alseid of Life's Bounty,thb,1
1,Adaptive Shimmerer,iko,1
1,Axgard Braggart,khm,1
`,
	);
	await addCard(server, (await printing('zen', '21')).scryfall_id, { photo: 'single-zen-21.jpg' });
}

/** Another device changes a card's count by one; the card by its name, or its id. */
async function otherDevice(server: Server, name: string, change: 1 | -1) {
	const card = (await library(server)).find((c) => c.name === name || c.card_id === name)!;
	const reply = await request(server, `/api/cards/${card.card_id}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ count_change: change }),
	});
	expect(reply.status).toBe(200);
}

const TILES = 'main .grid > button';
/** Every tile marked, so that one drawn again is told from one kept. */
const mark = (page: Page) =>
	page.locator(TILES).evaluateAll((all) => {
		for (const t of all) Object.assign(t, { kept: true });
	});
const redrawn = (page: Page) =>
	page
		.locator(TILES)
		.evaluateAll((all) => ({ tiles: all.length, redrawn: all.filter((t) => !('kept' in t)).length }));
const tile = (page: Page, name: string) => page.locator(TILES, { hasText: name });

/** The theme alternates over the viewports, so that both are seen. */
const scheme = (vp: Viewport) => (['tablet', '2k'].includes(vp) ? 'light' : 'dark');

// Coming back to the tab exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.return.unchanged at ${vp}: a return with nothing changed loads the library once and changes nothing on screen: no tile drawn again, the focus kept, no spinner, the address kept`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back } = await returnable(page);
		await page.evaluate(() => {
			Object.assign(window, { spinners: 0 });
			new MutationObserver(() => {
				if (document.querySelector('main [role="status"]')) Object.assign(window, { spinners: 1 });
			}).observe(document.body, { subtree: true, childList: true });
		});
		await tile(page, 'Wings of Aesthir').focus();
		await mark(page);

		expect(await back(), 'one load').toBe(1);
		expect(await redrawn(page), 'no tile drawn again').toEqual({ tiles: 12, redrawn: 0 });
		await expect(tile(page, 'Wings of Aesthir'), 'the focus kept').toBeFocused();
		await expect(tile(page, 'Inferno Titan')).toHaveAttribute('aria-label', 'Inferno Titan, 2 copies');
		expect(
			await page.evaluate(() => (window as unknown as { spinners: number }).spinners),
			'no spinner',
		).toBe(0);
		expect(new URL(page.url()).search).toBe('?sort=name');
	});

	test(`2b.library.return.count-changed at ${vp}: after another device took a card from ×2 to ×1, a return loads the library once and that tile reads ×1, drawn in place like every other; the focus kept`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back } = await returnable(page);
		await tile(page, 'Wings of Aesthir').focus();
		await mark(page);

		await otherDevice(server, 'Inferno Titan', -1);
		await expect(tile(page, 'Inferno Titan'), 'not before the return').toHaveAttribute(
			'aria-label',
			'Inferno Titan, 2 copies',
		);
		expect(await back(), 'one load').toBe(1);
		await expect(tile(page, 'Inferno Titan')).toHaveAttribute('aria-label', 'Inferno Titan');
		expect(await redrawn(page), 'no tile drawn again').toEqual({ tiles: 12, redrawn: 0 });
		await expect(tile(page, 'Wings of Aesthir'), 'the focus kept').toBeFocused();
	});

	test(`2b.library.return.visibility at ${vp}: the tab hidden and shown again (visibilitychange): no load while hidden, one once shown, and the tile shows the count another device made`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { seen } = await returnable(page);
		await otherDevice(server, 'Inferno Titan', 1);

		// This Chromium never hides a tab of its own accord: the page is told so, as a phone would tell it,
		// by both `visibilityState` and `hidden`, and with an event that bubbles, as the browser's does.
		const tell = (state: 'hidden' | 'visible') =>
			page.evaluate((state) => {
				Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
				Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
				document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
			}, state);
		const before = (await seen()).started;
		await page.clock.install();
		await tell('hidden');
		await runClockOut(page);
		expect((await seen()).started - before, 'no load while hidden').toBe(0);
		await tell('visible');
		await expect(tile(page, 'Inferno Titan')).toHaveAttribute('aria-label', 'Inferno Titan, 3 copies');
		await expect.poll(async () => ((s) => s.handled === s.started)(await seen())).toBe(true);
		expect((await seen()).started - before, 'one load in all').toBe(1);
	});

	test(`2b.library.return.load-fails at ${vp}: a return whose load fails leaves the screen as it was, shows no notice, throws nothing and leaves the app working; the next return shows what another device changed`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back } = await returnable(page);
		await mark(page);
		await otherDevice(server, 'Inferno Titan', -1);
		// From before the failed return: every error the page throws, and every notice it shows (a notice
		// is a button in a popover, the page's or a sheet's), however soon it goes again.
		const thrown: string[] = [];
		page.on('pageerror', (err) => thrown.push(err.message));
		await page.evaluate(() => {
			const notices: string[] = [];
			Object.assign(window, { notices });
			new MutationObserver((records) => {
				for (const r of records)
					for (const n of r.addedNodes)
						if (n instanceof Element && n.closest('[popover]')) notices.push(n.textContent ?? '');
			}).observe(document.body, { subtree: true, childList: true });
		});

		await page.route('**/api/library', (route) => route.abort('connectionrefused'));
		await page.clock.install();
		expect(await back(), 'one load, refused').toBe(1);
		await runClockOut(page);
		await expect(tile(page, 'Inferno Titan')).toHaveAttribute('aria-label', 'Inferno Titan, 2 copies');
		expect(await redrawn(page), 'every tile as it was').toEqual({ tiles: 12, redrawn: 0 });
		await expect(page.getByText("Can't reach the server")).toHaveCount(0);
		expect(
			await page.evaluate(() => (window as unknown as { notices: string[] }).notices),
			'no notice',
		).toEqual([]);
		expect(thrown, 'nothing thrown').toEqual([]);
		// The app still works: a card's detail opens, and closes.
		await press(tile(page, 'Wings of Aesthir'));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(detail.getByRole('heading', { level: 2, name: 'Wings of Aesthir' })).toBeVisible();
		await press(detail.getByRole('button', { name: 'Close' }));
		await expect(detail).toBeHidden();

		await page.unroute('**/api/library');
		expect(await back()).toBe(1);
		await expect(tile(page, 'Inferno Titan')).toHaveAttribute('aria-label', 'Inferno Titan');
	});

	test(`2b.library.return.filters-focus at ${vp}: with Filters open and a set's checkbox focused, a return with nothing changed, then one after another device changed a count, draws no row again and keeps the focus`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back } = await returnable(page);
		await press(page.getByRole('button', { name: /^Filters/ }));
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		const rows = sheet.locator('li');
		await expect(rows.first()).toBeVisible();
		await rows.evaluateAll((all) => {
			for (const r of all) Object.assign(r, { kept: true });
		});
		const box = sheet
			.locator('section', { has: page.getByRole('heading', { name: 'Set', exact: true }) })
			.getByRole('checkbox')
			.nth(2);
		await box.focus();
		const count = await rows.count();

		for (const change of [false, true]) {
			if (change) await otherDevice(server, 'Inferno Titan', -1);
			expect(await back()).toBe(1);
			expect(
				await rows.evaluateAll((all) => all.filter((r) => !('kept' in r)).length),
				'no row drawn again',
			).toBe(0);
			await expect(rows).toHaveCount(count);
			await expect(box, 'the focus kept').toBeFocused();
		}
	});

	test(`2b.library.return.scroll at ${vp}: 240 cards scrolled halfway down; after another device changed the 121st, a return keeps the scroll position and the tile at the middle of the screen, and draws no tile again`, async ({
		server,
		open,
	}) => {
		const m11 = (await indexOf()).rows.filter((r) => r.set_code === 'm11' && r.lang === 'en').slice(0, 240);
		await importCards(
			server,
			`Count,Name,Edition,Collector Number\n${m11.map((r) => `1,card,m11,${r.collector_number}`).join('\n')}\n`,
		);
		const page = await open(server, vp, { colorScheme: scheme(vp) });
		const { back } = await returnable(page);
		await expect(page.locator(TILES)).toHaveCount(240);
		await mark(page);
		/** The scroll position, and whether the first tile reaching below the middle of the screen is the marked one. */
		const where = () =>
			page.evaluate(() => {
				const middle = [...document.querySelectorAll('main .grid > button')].find(
					(t) => t.getBoundingClientRect().bottom > innerHeight / 2,
				);
				return { y: scrollY, middle: middle !== undefined && 'middle' in middle };
			});
		await page.evaluate(() => {
			scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2);
			const middle = [...document.querySelectorAll('main .grid > button')].find(
				(t) => t.getBoundingClientRect().bottom > innerHeight / 2,
			);
			Object.assign(middle!, { middle: true });
		});
		const before = await where();
		expect(before.y).toBeGreaterThan(0);

		const card = (await library(server))[120]!;
		await otherDevice(server, card.card_id, 1);
		expect(await back()).toBe(1);
		await expect(page.locator(TILES).nth(120), 'the change shown').toHaveAttribute(
			'aria-label',
			`${card.name}, 2 copies`,
		);
		expect(await where(), 'the same scroll position and middle tile').toEqual(before);
		expect(await redrawn(page), 'no tile drawn again').toEqual({ tiles: 240, redrawn: 0 });
	});
}
