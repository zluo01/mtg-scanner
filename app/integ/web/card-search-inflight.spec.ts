import type { Locator, Page, Request } from '@playwright/test';
import { bounded, importCards, indexOf, printing, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, type Fixtures, press, test, type Viewport } from '../harness/web.ts';

/**
 * Wings of Aesthir in the library, its detail open, "Wrong card?" pressed and the search for its name answered;
 * then the field cleared, and the help text it shows read.
 */
async function searchCleared(server: Server, open: Fixtures['open'], vp: Viewport) {
	const wings = await printing('me2', '199');
	await importCards(server, `Count,Name,Edition,Collector Number\n1,${wings.name},me2,199\n`);
	const page = await open(server, vp);
	await press(page.locator('main').getByRole('button', { name: wings.name, exact: true }));
	const sheet = page.getByRole('dialog', { name: 'Card details' });
	await press(sheet.getByRole('button', { name: 'Wrong card?' }));
	await expect(sheet.getByRole('listitem').first()).toBeVisible();
	const field = sheet.getByRole('searchbox');
	await field.fill('');
	await expect(sheet.getByRole('listitem')).toHaveCount(0);
	return { page, sheet, field, help: await said(sheet) };
}

/** What the sheet says in words, outside the list: the help text, an error or "No printings found". */
const said = (sheet: Locator) => sheet.locator('p:not(li p)').allTextContents();

/**
 * The search for `text` held in flight until `release()`: `sent()` once the page has sent it (within the
 * bound), and `ended()` once the page is done with it: a task after it has read the answer, by any of the
 * body's readers, or after the request failed or was given up.
 */
async function holdSearch(page: Page, text: string) {
	let release!: () => void;
	const released = new Promise<void>((resolve) => {
		release = resolve;
	});
	let held!: (request: Request) => void;
	const request = new Promise<Request>((resolve) => {
		held = resolve;
	});
	await page.route(
		(url) => url.pathname === '/api/search' && url.searchParams.get('q') === text,
		async (route) => {
			held(route.request());
			await released;
			// A search the page has given up meanwhile goes nowhere.
			await route.continue().catch(() => {});
		},
	);
	await page.evaluate((text) => {
		const over = { searches: 0 };
		Object.assign(window, { over });
		const later = setTimeout.bind(window);
		const fetch = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			const url = new URL(String(input), location.href);
			if (url.pathname !== '/api/search' || url.searchParams.get('q') !== text) return fetch(input, init);
			let counted = false;
			const done = () => {
				if (counted) return;
				counted = true;
				later(() => over.searches++);
			};
			try {
				const res = await fetch(input, init);
				const body = res as unknown as Record<string, () => Promise<unknown>>;
				for (const reader of ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']) {
					const read = body[reader]?.bind(res);
					if (read) body[reader] = () => read().finally(done);
				}
				return res;
			} catch (err) {
				done();
				throw err;
			}
		};
	}, text);
	return {
		sent: () => bounded(`the search for "${text}" sent`, request),
		release,
		ended: () =>
			expect
				.poll(
					() => page.evaluate(() => (window as unknown as { over: { searches: number } }).over.searches),
					`the search for "${text}" done with`,
				)
				.toBe(1),
	};
}

// Typing into the card search exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.search.replace-inflight at ${vp}: "kor" in flight and typed on to "kor outfitter": the search for "kor", let go once "kor outfitter" is answered, shows nothing; the list is that of "kor outfitter"`, async ({
		server,
		open,
	}) => {
		const { rows } = await indexOf();
		const kor = [...new Set(rows.filter((r) => r.name === 'Kor Outfitter').map((r) => r.scryfall_id))];
		const { page, sheet, field } = await searchCleared(server, open, vp);
		const search = await holdSearch(page, 'kor');
		await field.pressSequentially('kor', { delay: 60 });
		await search.sent();

		await field.pressSequentially(' outfitter', { delay: 60 });

		await expect(sheet.getByRole('listitem'), 'the answer for "kor outfitter"').toHaveCount(kor.length);
		// The search for "kor" let go, and over, answered or not: what the person sees then.
		search.release();
		await search.ended();
		// Every printing of Kor Outfitter, and no word from the search for "kor".
		await expect(sheet.getByRole('listitem')).toHaveCount(kor.length);
		await expect(sheet.locator('li button p:first-child')).toHaveText(kor.map(() => 'Kor Outfitter'));
		expect(await said(sheet), 'no error, no "No printings found"').toEqual([]);
	});

	test(`2b.cards.search.shrink-inflight at ${vp}: "titan" in flight and the field cut to "t": the search for "titan", let go, shows nothing; the help text`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field, help } = await searchCleared(server, open, vp);
		const search = await holdSearch(page, 'titan');
		await field.fill('titan');
		await search.sent();

		await field.fill('t');

		await expect.poll(() => said(sheet), 'the help text, as for an empty field').toEqual(help);
		// The search for "titan" let go, and over, answered or not: what the person sees then.
		search.release();
		await search.ended();
		await expect.poll(() => said(sheet), 'still the help text').toEqual(help);
		await expect(sheet.getByRole('listitem'), 'no printing listed').toHaveCount(0);
	});
}
