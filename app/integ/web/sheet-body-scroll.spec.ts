import type { Page } from '@playwright/test';
import { importCards, indexOf } from '../harness/server.ts';
import { expect, press, swipe, TOUCH_VIEWPORTS, test } from '../harness/web.ts';

/**
 * Seventy-two cards of Zendikar from the index: the page scrolls at every viewport, and the filter sheet's
 * body (its artist list among it) is taller than the sheet.
 */
async function zendikar(): Promise<string> {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 72);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	return `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n`;
}

/** The filter sheet's scrolling body: the part between its header and its footer. */
const BODY = '.sheet-panel > .overflow-y-auto';

/** Where things are at one moment: the sheet with its header, body and footer, the body's scroll, the page's. */
type Where = { sheet: string[]; scrolled: number; page: number };

/**
 * From now on, where things are at every touch move. The sheet's own box and the boxes of its three parts
 * must not move; the body's content moves as it scrolls. The window's listener runs after the page's own.
 */
const watch = (page: Page) =>
	page.evaluate((body) => {
		const d = document.querySelector('dialog[open]')!;
		const where = () => ({
			sheet: [d, ...d.querySelector('.sheet-panel')!.children].map((el) =>
				JSON.stringify(el.getBoundingClientRect()),
			),
			scrolled: d.querySelector(body)!.scrollTop,
			page: scrollY,
		});
		const seen = { before: where(), moves: [] as unknown[] };
		Object.assign(window, { seen, where });
		window.addEventListener('touchmove', () => seen.moves.push(where()));
	}, BODY);
const seen = (page: Page) =>
	page.evaluate(() => (window as unknown as { seen: { before: Where; moves: Where[] } }).seen);
const now = (page: Page) => page.evaluate(() => (window as unknown as { where: () => Where }).where());

/** The sheet and the page where they were before the gesture, at each of its moves. */
function unmoved(before: Where, moves: Where[]) {
	expect(moves.length, 'the moves reached the page').toBeGreaterThan(0);
	for (const [i, at] of moves.entries()) {
		expect(at.sheet, `the sheet where it was, at move ${i + 1}`).toEqual(before.sheet);
		expect(at.page, `the page behind where it was, at move ${i + 1}`).toBe(400);
	}
}

// A finger exists at the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.sheets.scroll-inside.touch at ${vp}: in the filter sheet a swipe up scrolls its body, and a swipe down in the scrolled body scrolls it back instead of dragging the sheet; the sheet and the page behind stay`, async ({
		server,
		open,
	}) => {
		await importCards(server, await zendikar());
		const page = await open(server, vp);
		await page.evaluate(() => window.scrollTo(0, 400));
		await press(page.getByRole('button', { name: /^Filters/ }));
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		await expect(sheet).toBeVisible();
		const body = sheet.locator(BODY);

		await watch(page);
		expect((await seen(page)).before.scrolled, 'the body at its top').toBe(0);
		await swipe(body, { dy: -200, moves: 10, everyMs: 16 });
		await expect.poll(async () => (await now(page)).scrolled, 'the body scrolled').toBeGreaterThan(0);
		const up = await seen(page);
		unmoved(up.before, up.moves);
		const scrolled = (await now(page)).scrolled;

		await watch(page);
		await swipe(body, { dy: 150, moves: 6, everyMs: 16 });
		await expect
			.poll(async () => (await now(page)).scrolled, 'the body scrolled back')
			.toBeLessThan(scrolled);
		const down = await seen(page);
		unmoved(down.before, down.moves);

		await expect(sheet).toBeVisible();
		const end = await now(page);
		expect(end.sheet, 'and after it, the sheet where it was').toEqual(up.before.sheet);
		expect(end.page, 'and the page behind').toBe(400);
	});
}
