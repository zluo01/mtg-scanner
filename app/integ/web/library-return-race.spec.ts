import type { Page } from '@playwright/test';
import { addCard, bounded, importCards, library, printing, request } from '../harness/server.ts';
import { ALL_VIEWPORTS, canBeSeen, expect, press, runClockOut, test, type Viewport } from '../harness/web.ts';

// `card-added` looks for something that must not be shown while a return's load is on its way (a
// spinner, a blank count). It takes the page's clock before the return and runs it out (runClockOut,
// README.md, "Where the expectation is that something does not happen") before it looks, and records
// from before the return whatever is shown, however briefly. What the return sets going: the app's
// `focus` listener starts a library load at once (lib/library.ts), whose answer the test holds until
// after the look on purpose (the look is at the screen while the load is on its way); no timer and no
// animation. None of the rest is on the README's list of what a turn does not wait for. `gone-during-load`
// takes the page's clock before its press and pauses it, so that the notice, which leaves after 4 s by
// that clock, is still there while the load is held; after the load is let through it runs the clock out
// before it looks for what must not happen (the detail or the tile back, the count gone wrong). What the
// press sets going: the request and its answer, the notice and its 4 s timer (toast.ts), the sheet closed
// (Dialog.tsx); and the held load's answer when it is let through.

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
		handled,
		/** A real return; the number of loads it started (not waiting for them). */
		async back() {
			const before = await seen();
			await other.bringToFront();
			await expect.poll(async () => (await seen()).blurs).toBe(before.blurs + 1);
			await page.bringToFront();
			await expect.poll(async () => (await seen()).focuses).toBe(before.focuses + 1);
			return (await seen()).started - before.started;
		},
	};
}

/**
 * The next library load: the server answers it at once (what it holds now), and the answer is held
 * back from the page until `release()`.
 */
async function holdNextLoad(page: Page) {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	let fetched!: () => void;
	const answered = new Promise<void>((resolve) => {
		fetched = resolve;
	});
	await page.route(
		'**/api/library',
		async (route) => {
			const response = await route.fetch();
			fetched();
			await gate;
			await route.fulfill({ response });
		},
		{ times: 1 },
	);
	return { answered, release };
}

const LIBRARY = `Count,Name,Edition,Collector Number
2,Inferno Titan,m11,146
1,Wings of Aesthir,me2,199
1,Lightning Bolt,2ed,162
1,Llanowar Elves,2ed,211
`;
const tile = (page: Page, name: string) => page.locator('main .grid > button', { hasText: name });

/** The theme alternates over the viewports, so that both are seen. */
const scheme = (vp: Viewport) => (['tablet', '2k'].includes(vp) ? 'light' : 'dark');

// Coming back to the tab exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.return.card-added at ${vp}: a card another device added to an empty library appears after a return, and while the return's load is on its way no loading state shows: no spinner, the count not blank`, async ({
		server,
		open,
	}) => {
		// An empty library, where a loading state would show.
		const page = await open(server, vp, { colorScheme: scheme(vp) });
		const { back } = await returnable(page);
		const count = page.locator('header .h-12 > span');
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id); // another device scans Inferno Titan
		// From before the return: whether a spinner or a blank count is shown at any moment.
		await page.evaluate(() => {
			const shown = { spinner: false, blankCount: false };
			Object.assign(window, { shown });
			new MutationObserver(() => {
				if (document.querySelector('main [role="status"]')) shown.spinner = true;
				if (document.querySelector('header .h-12 > span')?.textContent === '') shown.blankCount = true;
			}).observe(document.body, { subtree: true, childList: true, characterData: true });
		});

		const load = await holdNextLoad(page);
		await page.clock.install();
		expect(await back(), 'one load').toBe(1);
		// The server has answered; the page has not had it yet.
		await bounded("the return's load answered by the server", load.answered);
		await runClockOut(page);
		await expect(page.locator('main [role="status"]'), 'no spinner on the way').toHaveCount(0);
		await expect(count, 'the count not blank on the way').not.toHaveText('');

		load.release();
		await expect(tile(page, titan.name), 'the card added elsewhere').toBeVisible();
		expect(
			await page.evaluate(() => (window as unknown as { shown: object }).shown),
			'no loading state at any moment',
		).toEqual({ spinner: false, blankCount: false });
	});

	test(`2b.library.return.change-during-load at ${vp}: a copy added in the detail while a return's load is on its way stands: the load's older answer, let through after, never shows the old count`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back, handled } = await returnable(page);
		await press(tile(page, 'Inferno Titan'));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		const more = detail.getByRole('button', { name: 'One more copy' });
		const copies = more.locator('xpath=preceding-sibling::span[1]');
		await expect(copies).toHaveText('2');

		const load = await holdNextLoad(page);
		expect(await back()).toBe(1);
		// The server's answer, ×2, taken before the copy below.
		await bounded("the return's load answered by the server", load.answered);
		await press(more);
		await expect(copies).toHaveText('3');
		await expect(more, 'its answer received').toBeEnabled();
		// Every number the detail shows from here on.
		await copies.evaluate((span) => {
			const shown: string[] = [];
			Object.assign(window, { shown });
			new MutationObserver(() => shown.push(span.textContent ?? '')).observe(span, {
				subtree: true,
				childList: true,
				characterData: true,
			});
		});
		load.release();
		await handled();

		await expect(copies).toHaveText('3');
		expect(
			await page.evaluate(() => (window as unknown as { shown: string[] }).shown),
			'never ×2 again',
		).not.toContain('2');
		expect((await library(server)).find((c) => c.name === 'Inferno Titan')!.count, 'the server holds 3').toBe(
			3,
		);
	});

	test(`2b.library.return.import-during-load at ${vp}: a card imported in Settings while a return's load is on its way stays on the grid when that load's older answer is let through`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back, handled } = await returnable(page);

		const load = await holdNextLoad(page);
		expect(await back()).toBe(1);
		await bounded("the return's load answered by the server", load.answered);
		await press(page.locator('header').getByRole('button', { name: 'Settings' }));
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await settings.locator('input[type=file]').setInputFiles({
			name: 'shock.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from('Count,Name,Edition,Collector Number\n1,Shock,aer,98\n'),
		});
		await expect(tile(page, 'Shock'), 'the import shown').toHaveCount(1);
		await press(settings.getByRole('button', { name: 'Close' }));
		await expect(settings).toBeHidden();
		load.release();
		await handled();

		await expect(tile(page, 'Shock'), 'still there').toHaveCount(1);
	});

	test(`2b.library.return.delete-during-load at ${vp}: a card deleted in its detail while a return's load is on its way does not come back when that load's older answer is let through`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back, handled } = await returnable(page);

		const load = await holdNextLoad(page);
		expect(await back()).toBe(1);
		await bounded("the return's load answered by the server", load.answered);
		await press(tile(page, 'Wings of Aesthir'));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await press(detail.getByRole('button', { name: 'Delete from library' }));
		await press(detail.getByRole('button', { name: 'Delete', exact: true }));
		await expect(detail).toBeHidden();
		await expect(tile(page, 'Wings of Aesthir'), 'deleted').toHaveCount(0);
		load.release();
		await handled();

		await expect(tile(page, 'Wings of Aesthir'), 'still gone').toHaveCount(0);
	});

	test(`2b.library.return.gone-during-load at ${vp}: One fewer copy on a card another device has deleted, answered 404 while a return's load is on its way: the notice, and the card off the screen at once (its tile gone, its detail closed, the count right) before that load is let through, and still so after`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { back, handled } = await returnable(page);
		const count = page.locator('header .h-12 > span');
		await expect(count).toHaveText('4 cards');
		await press(tile(page, 'Inferno Titan'));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(detail.getByRole('heading', { level: 2, name: 'Inferno Titan' })).toBeVisible();
		// Another device deletes Inferno Titan, straight to the server; this screen does not hear of it.
		const titan = (await library(server)).find((c) => c.name === 'Inferno Titan')!;
		expect((await request(server, `/api/cards/${titan.card_id}`, { method: 'DELETE' })).status).toBe(200);

		const load = await holdNextLoad(page);
		expect(await back(), 'one load').toBe(1);
		// The server has answered, without Inferno Titan; the page has not had it yet.
		await bounded("the return's load answered by the server", load.answered);
		await page.clock.install();
		await page.clock.pauseAt(await page.evaluate(() => Date.now()));
		const answered = page.waitForResponse((r) => r.request().method() === 'PUT');
		await press(detail.getByRole('button', { name: 'One fewer copy' }));
		expect((await answered).status(), 'the card is gone').toBe(404);

		// The return's load is still held.
		await expect(detail, 'the detail closes').toBeHidden();
		await expect(tile(page, 'Inferno Titan'), 'its tile goes').toHaveCount(0);
		await expect(count, 'the count follows').toHaveText('3 cards');
		const notice = page.getByRole('button', { name: 'Inferno Titan was already removed.', exact: true });
		await expect(notice).toBeVisible();
		expect(await canBeSeen(notice), 'the notice can be seen').toBe(true);

		load.release();
		await handled();
		await runClockOut(page);
		await expect(detail, 'still closed').toBeHidden();
		await expect(tile(page, 'Inferno Titan'), 'still gone').toHaveCount(0);
		await expect(count, 'still right').toHaveText('3 cards');
	});
}
