import type { Page } from '@playwright/test';
import { importCards, indexOf } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, press, runClockOut, swipe, TOUCH_VIEWPORTS, test } from '../harness/web.ts';

/** Seventy-two cards of Zendikar from the index, so that the page scrolls at every viewport. */
async function zendikar(): Promise<string> {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 72);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	return `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n`;
}

const SHEETS = [
	{ toolbar: /^Sort:/, dialog: 'Sort cards' },
	{ toolbar: /^Filters/, dialog: 'Filters' },
];

interface Seen {
	/** The page's scroll position at every scroll from now on. */
	scrolls: number[];
	/** The wheel events the page has received. */
	wheels: number;
	/** Each touch move the page has received: whether it could be cancelled, and whether it was. */
	moves: { cancelable: boolean; prevented: boolean }[];
}

/**
 * Record what reaches the page and every scroll it takes, from now on. The listeners are the window's,
 * so they run after the sheet's own: a move the sheet cancels is seen cancelled.
 */
const record = (page: Page) =>
	page.evaluate(() => {
		const seen = { scrolls: [] as number[], wheels: 0, moves: [] as unknown[] };
		Object.assign(window, { seen });
		window.addEventListener('scroll', () => seen.scrolls.push(scrollY));
		window.addEventListener('wheel', () => seen.wheels++, { passive: true });
		window.addEventListener(
			'touchmove',
			(e) => seen.moves.push({ cancelable: e.cancelable, prevented: e.defaultPrevented }),
			{ passive: true },
		);
	});
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: Seen }).seen);

/**
 * Two frames drawn by the browser, timed on the document's own timeline, which the page clock does not
 * run: a scroll that an input started in the browser has been applied to the page by then.
 *
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against these inputs: the wheel reaches no handler of the app; a finger on the backdrop reaches the
 * sheet's touch handler, which cancels the move and starts no drag (it moves upwards). Neither sets a
 * timer, frame or transition, an SVG, shadow-root or endless animation, or a request. What the route
 * is about, a scroll of the page, would be the browser's own (a wheel or a touch scroll, smooth or
 * not), which runClockOut does not wait for: hence the two frames drawn after it.
 */
const twoFramesDrawn = (page: Page) =>
	page.evaluate(async () => {
		for (let i = 0; i < 2; i++) await document.documentElement.animate([], { duration: 1 }).finished;
	});

/** The library scrolled to `y`, with the sheet open from its toolbar button and the recording started. */
async function openOver(page: Page, y: number, toolbar: RegExp, dialog: string) {
	await page.evaluate((y) => window.scrollTo(0, y), y);
	await press(page.getByRole('button', { name: toolbar }));
	const sheet = page.getByRole('dialog', { name: dialog });
	await expect(sheet).toBeVisible();
	await record(page);
	return sheet;
}

// A wheel exists where there is a mouse: the three desktop viewports.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.library.sheet.lock-wheel at ${vp}: with the sort or the filter sheet open, a 600 px wheel over the backdrop does not scroll the page behind`, async ({
		server,
		open,
	}) => {
		await importCards(server, await zendikar());
		const page = await open(server, vp);
		// The page must stay where it is: its clock in the test's hands.
		await page.clock.install();
		// The state of the route: the page at 400 px (200 px at 4K).
		const y = vp === '4k' ? 200 : 400;
		for (const { toolbar, dialog } of SHEETS) {
			const sheet = await openOver(page, y, toolbar, dialog);

			// Over the backdrop, left of the modal.
			await page.mouse.move(20, 300);
			await page.mouse.wheel(0, 600);
			await expect
				.poll(async () => (await seen(page)).wheels, `${dialog}: the wheel reached the page`)
				.toBe(1);
			await runClockOut(page);
			// runClockOut does not wait for the browser's own scrolling (see twoFramesDrawn).
			await twoFramesDrawn(page);

			const away = (await seen(page)).scrolls.filter((at) => at !== y);
			expect(away, `${dialog}: the page never scrolled away`).toEqual([]);
			expect(await page.evaluate(() => scrollY), `${dialog}: the page where it was`).toBe(y);
			await expect(sheet).toBeVisible();
			await press(sheet.getByRole('button', { name: 'Close' }));
			await expect(sheet).toBeHidden();
		}
	});
}

// A finger exists at the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.library.sheet.lock-touch at ${vp}: with the sort or the filter sheet open, a finger moving up on the backdrop near the top does not scroll the page behind, and the sheet cancels every such move`, async ({
		server,
		open,
	}) => {
		await importCards(server, await zendikar());
		const page = await open(server, vp);
		// The page must stay where it is, at any speed of the finger: its clock in the test's hands.
		await page.clock.install();
		for (const { toolbar, dialog } of SHEETS) {
			const sheet = await openOver(page, 400, toolbar, dialog);

			// The page's title lies under the backdrop at the top of the screen (y 28): a touch there lands
			// on the backdrop. Eight 3 px moves upwards.
			const gesture = { dy: -24, moves: 8, everyMs: 16 };
			await swipe(page.getByRole('heading', { level: 1, name: 'MTG Scanner' }), gesture);
			await runClockOut(page);
			// runClockOut does not wait for the browser's own scrolling (see twoFramesDrawn).
			await twoFramesDrawn(page);

			// Chromium holds back the moves inside its touch slop (about 15 px from the start); the rest arrive.
			const { moves, scrolls } = await seen(page);
			expect(moves.length, `${dialog}: the moves reached the page`).toBeGreaterThan(0);
			// Phase 5, the scroll lock: the sheet's touch handler prevents a move on the backdrop, besides the
			// root's `overflow: hidden`, which in this browser alone also keeps the page still.
			expect(moves, `${dialog}: every move on the backdrop cancelled by the sheet`).toEqual(
				moves.map(() => ({ cancelable: true, prevented: true })),
			);
			expect(
				scrolls.filter((at) => at !== 400),
				`${dialog}: the page never scrolled away`,
			).toEqual([]);
			expect(await page.evaluate(() => scrollY), `${dialog}: the page where it was`).toBe(400);
			await expect(sheet).toBeVisible();
			await press(sheet.getByRole('button', { name: 'Close' }));
			await expect(sheet).toBeHidden();
		}
	});
}
