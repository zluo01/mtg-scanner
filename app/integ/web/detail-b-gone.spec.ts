import type { Locator, Page, Response } from '@playwright/test';
import { addCard, importCards, printing, request, rows, type Server, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	canBeSeen,
	expect,
	type Fixtures,
	press,
	runClockOut,
	test,
	type Viewport,
} from '../harness/web.ts';

// A change or a delete of a card that is gone (Phase 6, open decision 29): the server's 404 is told by its
// status; an ordinary notice names the card, the card leaves the screen (its tile goes, the count follows,
// the detail closes) and the library is loaded again. Each test takes the page's clock before the action
// and pauses it, so that the notice, which leaves after 4 s by the page's clock, is still there to be
// looked at; then it runs the clock out (runClockOut, README.md, "Where the expectation is that something
// does not happen") before it looks for what must not happen: another notice, the detail or the tile back,
// anything stored. What the action sets going: the request and its answer, the notice and its 4 s timer
// (toast.ts), the library's load and its answer, the sheet closed (Dialog.tsx); none of it is on the
// README's list of what a turn does not wait for. The pause stops no request: the server's answers arrive
// whatever the page's clock.

/** The theme alternates over the viewports, so that the notice is seen in both. */
const scheme = (vp: Viewport) => (['tablet', '2k'].includes(vp) ? 'light' : 'dark');

/**
 * Kor Outfitter imported at x3, beside a scanned Inferno Titan, and Kor's detail open; then another device
 * deletes Kor, straight to the server, which this screen does not hear of.
 */
async function deletedBehind(server: Server, open: Fixtures['open'], vp: Viewport) {
	const kor = await printing('zen', '21');
	const titan = await printing('m11', '146');
	await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
	await addCard(server, titan.scryfall_id);
	const id = rows(server).find((r) => r.scryfall_id === kor.scryfall_id)!.card_id;
	const page = await open(server, vp, { colorScheme: scheme(vp) });
	await press(page.locator('main').getByRole('button', { name: `${kor.name}, 3 copies`, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name: kor.name })).toBeVisible();
	expect((await request(server, `/api/cards/${id}`, { method: 'DELETE' })).status).toBe(200);
	return { kor, titan, id, page, detail };
}

/** The text of every notice the page shows from now on, each once: the page's copy and an open sheet's. */
async function noticesFrom(page: Page) {
	await page.evaluate(() => {
		const seen: string[] = [];
		Object.assign(window, { seen });
		new MutationObserver((records) => {
			for (const r of records) {
				if (!(r.target as Element).classList.contains('toast-layer')) continue;
				for (const n of r.addedNodes) seen.push(n.textContent ?? '');
			}
		}).observe(document.body, { childList: true, subtree: true });
	});
	return () => page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)]);
}

/** Every answer to the app's requests to /api from now on, as `METHOD path status`. */
function answersFrom(page: Page) {
	const answers: string[] = [];
	page.on('response', (r: Response) => {
		const { pathname } = new URL(r.url());
		if (pathname.startsWith('/api/')) answers.push(`${r.request().method()} ${pathname} ${r.status()}`);
	});
	return answers;
}

/** A notice's background beside the theme's ink and error colours, each as the page computes it. */
function colours(notice: Locator) {
	return notice.evaluate((el) => {
		const resolve = (name: string) => {
			const probe = document.createElement('span');
			probe.style.color = `var(${name})`;
			document.body.append(probe);
			const colour = getComputedStyle(probe).color;
			probe.remove();
			return colour;
		};
		return { background: getComputedStyle(el).backgroundColor, ink: resolve('--ink'), bad: resolve('--bad') };
	});
}

/** A card's tile, read by CSS: with a sheet open, the page behind it is inert. */
const tileOf = (page: Page, name: string) => page.locator('main .grid > button', { hasText: name });

/** Azusa's Many Journeys (NEO 172) in "Change printing": another card than the one the detail is on. */
const neo172 = (detail: Locator) =>
	detail.getByRole('listitem').getByRole('button', { name: /\bneo 172\b/i });

/** The requests the detail sends about one card, as a person makes them. */
const ACTIONS = [
	{
		route: 'count-plus',
		what: 'One more copy',
		method: 'PUT',
		make: (detail: Locator) => press(detail.getByRole('button', { name: 'One more copy' })),
	},
	{
		route: 'count',
		what: 'One fewer copy',
		method: 'PUT',
		make: (detail: Locator) => press(detail.getByRole('button', { name: 'One fewer copy' })),
	},
	{
		route: 'foil',
		what: 'The foil switch',
		method: 'PUT',
		make: (detail: Locator) => press(detail.getByRole('button', { name: 'Not foil' })),
	},
	{
		route: 'printing',
		what: "Wrong card? and Azusa's Many Journeys (NEO 172) picked",
		method: 'PUT',
		before: async (detail: Locator) => {
			await press(detail.getByRole('button', { name: 'Wrong card?' }));
			await detail.getByRole('searchbox').fill('neo 172');
			await expect(neo172(detail)).toBeVisible();
		},
		make: (detail: Locator) => press(neo172(detail)),
	},
	{
		route: 'delete',
		what: 'Delete at the question',
		method: 'DELETE',
		before: (detail: Locator) => press(detail.getByRole('button', { name: 'Delete from library' })),
		make: (detail: Locator) => press(detail.getByRole('button', { name: 'Delete', exact: true })),
	},
];

// The detail's copy buttons, foil switch, Wrong card? and Delete exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const action of ACTIONS) {
		test(`2b.cards.detail.${action.route}.fail.real-404 at ${vp}: ${action.what} on a card another device has deleted: the server answers 404; the one notice, an ordinary one, reads "Kor Outfitter was already removed.", with neither the server's message nor the card's id; the card leaves the screen (its tile goes, the toolbar reads "1 card", its detail closes) and the library is loaded again; nothing stored changes`, async ({
			server,
			open,
		}) => {
			const { kor, titan, id, page, detail } = await deletedBehind(server, open, vp);
			const count = page.locator('header .h-12 > span');
			await expect(count, 'the two cards this screen knows of').toHaveText('2 cards');
			await action.before?.(detail);
			const shown = await noticesFrom(page);
			const answers = answersFrom(page);
			const stored = snapshot(server);
			await page.clock.install();
			await page.clock.pauseAt(await page.evaluate(() => Date.now()));

			await action.make(detail);

			const expected = [`${action.method} /api/cards/${id} 404`, 'GET /api/library 200'];
			await expect.poll(() => answers, "the server's 404, then the library loaded again").toEqual(expected);
			await expect(detail, 'the detail closes').toBeHidden();
			await expect(tileOf(page, kor.name), 'its tile goes').toHaveCount(0);
			await expect(tileOf(page, titan.name), 'the other card stays').toBeVisible();
			await expect(count, 'the count follows').toHaveText('1 card');
			const gone = `${kor.name} was already removed.`;
			const notice = page.getByRole('button', { name: gone, exact: true });
			await expect(notice).toBeVisible();
			expect(await canBeSeen(notice), 'the notice can be seen').toBe(true);
			const look = await colours(notice);
			expect(look.background, 'an ordinary notice, drawn in the ink colour as "Removed …" is').toBe(look.ink);
			expect(look.background, 'not an error notice').not.toBe(look.bad);

			await runClockOut(page);
			expect(await shown(), "the one notice: neither the server's message nor the card's id").toEqual([gone]);
			await expect(detail, 'the detail stays closed').toBeHidden();
			await expect(tileOf(page, kor.name), 'the tile stays gone').toHaveCount(0);
			await expect(count, 'the count stays').toHaveText('1 card');
			expect(answers, 'nothing more sent').toEqual(expected);
			expect(snapshot(server), 'nothing stored changes').toEqual(stored);
		});
	}
}
