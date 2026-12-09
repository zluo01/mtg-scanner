import { importCards, indexOf } from '../harness/server.ts';
import { expect, press, runClockOut, swipe, TOUCH_VIEWPORTS, test } from '../harness/web.ts';

// The test looks for something that must not happen after a level move (the sheet moved or closed). It
// takes the page's clock before the move and runs it out (runClockOut, README.md, "Where the expectation is
// that something does not happen") before it looks. What a level move sets going: the sheet's touch
// handler prevents it (Dialog.tsx: no drag, since the move is not downward); no timer, no animation. None
// of it is on the README's list of what a turn does not wait for.

/** Seventy-two cards of Zendikar from the index, so that the page scrolls at every viewport. */
async function zendikar(): Promise<string> {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 72);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	return `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n`;
}

/** Where things are at one moment: the sheet and everything in it, and the page behind. */
type Where = { boxes: string[]; page: number };
interface Seen {
	before: Where;
	/** At every touch move: where things are, and whether the move was kept from the page. */
	moves: (Where & { prevented: boolean })[];
}

/** Phase 5, Visual design: "moves on the backdrop, the header and an exhausted body are prevented". */
const GESTURE = { dx: 180, dy: 0, moves: 9, everyMs: 16 };

// A finger exists at the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.sheets.swipe-horizontal at ${vp}: a level 180 px move along the filter sheet's header is kept from the page; the sheet and everything in it stay where they were, open, and the page behind does not move`, async ({
		server,
		open,
	}) => {
		await importCards(server, await zendikar());
		const page = await open(server, vp);
		await page.evaluate(() => window.scrollTo(0, 400));
		await press(page.getByRole('button', { name: /^Filters/ }));
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		const title = sheet.getByRole('heading', { level: 2, name: 'Filters' });
		await expect(title).toBeVisible();
		// The window's listener runs after every listener of the page's elements.
		await sheet.evaluate((d) => {
			const where = () => ({
				boxes: [d, ...d.querySelectorAll('*')].map((el) => {
					const r = el.getBoundingClientRect();
					return `${el.tagName} ${r.x},${r.y} ${r.width}x${r.height}`;
				}),
				page: scrollY,
			});
			const seen = { before: where(), moves: [] as unknown[] };
			Object.assign(window, { seen, where });
			window.addEventListener('touchmove', (e) =>
				seen.moves.push({ ...where(), prevented: e.defaultPrevented }),
			);
		});
		// The page's timers and frames in the test's hands from before the move: a level move must leave the
		// sheet where it is at any speed.
		await page.clock.install();

		// Nine 20 px moves to the right, each past Chromium's touch slop, so that every one arrives.
		await swipe(title, GESTURE);

		const seen = await page.evaluate(() => (window as unknown as { seen: Seen }).seen);
		for (const [i, { boxes, page: y, prevented }] of seen.moves.entries()) {
			expect(prevented, `move ${i + 1} kept from the page`).toBe(true);
			expect(boxes, `the sheet and its content where they were, at move ${i + 1}`).toEqual(seen.before.boxes);
			expect(y, `the page behind where it was, at move ${i + 1}`).toBe(400);
		}
		// A move left to the browser starts a pan, and the browser then holds moves back.
		expect(seen.moves.length, 'every move reached the page').toBe(GESTURE.moves);
		await runClockOut(page);
		await expect(sheet, 'still open after the bound, by the page clock').toBeVisible();
		expect(
			await page.evaluate(() => (window as unknown as { where: () => Where }).where()),
			'and where it was',
		).toEqual(seen.before);
	});
}
