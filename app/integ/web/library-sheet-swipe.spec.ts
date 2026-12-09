import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, runClockOut, swipe, TOUCH_VIEWPORTS, test, VIEWPORTS } from '../harness/web.ts';

/** Eight sets and twelve artists, so that the filter sheet has its set and artist lists and scrolls. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Frost Titan,m11,55
1,Black Lotus,vma,4
1,Arid Mesa,zen,211
1,Little Girl,unh,16
1,Pacifism,m11,23
1,"Kozilek, Butcher of Truth",roe,6
1,Abu Ja'far,arn,1
1,Lotus Cobra,zen,168
1,Hamletback Goliath,m13,136
1,Inferno Titan,m11,146
1,Force of Will,mp2,14
`;

const SHEETS = {
	sort: { toolbar: /^Sort:/, dialog: 'Sort cards', title: 'Sort by' },
	filters: { toolbar: /^Filters/, dialog: 'Filters', title: 'Filters' },
};

/** Where the sheet is and where every element in it is: their boxes on the screen, in document order. */
interface Seen {
	top: number;
	boxes: string[];
}

/**
 * The sheet opened from the toolbar, with every position of it and its content recorded before the
 * gesture and at each touch move, however they would be moved. The listener is the window's, so it
 * runs after every listener of the page's elements.
 */
async function openWatched(page: Page, sheetOf: keyof typeof SHEETS): Promise<Locator> {
	const { toolbar, dialog } = SHEETS[sheetOf];
	await press(page.getByRole('button', { name: toolbar }));
	const sheet = page.getByRole('dialog', { name: dialog });
	await expect(sheet).toBeVisible();
	await sheet.evaluate((d) => {
		const where = () => ({
			top: d.getBoundingClientRect().top,
			boxes: [d, ...d.querySelectorAll('*')].map((el) => {
				const r = el.getBoundingClientRect();
				return `${el.tagName} ${r.x},${r.y} ${r.width}x${r.height}`;
			}),
		});
		const seen = { before: where(), moves: [] as unknown[] };
		Object.assign(window, { seen, where });
		window.addEventListener('touchmove', () => seen.moves.push(where()));
	});
	return sheet;
}

const seen = (page: Page) =>
	page.evaluate(() => (window as unknown as { seen: { before: Seen; moves: Seen[] } }).seen);
const now = (page: Page) => page.evaluate(() => (window as unknown as { where: () => Seen }).where());

/** A bottom sheet (below 640 px) follows the finger; a centred modal ignores the gesture. */
const bottomSheet = (vp: keyof typeof VIEWPORTS) => VIEWPORTS[vp].viewport.width < 640;

/** How many of the gesture's moves reached the page. */
const reached = async (page: Page) => (await seen(page)).moves.length;

/**
 * At a centred modal, with the page clock installed before the gesture: the modal and everything in it
 * where they were at every move, and, once runClockOut has let what the gesture set going run out,
 * still open and where they were.
 *
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against this gesture: at a centred modal the sheet's touch handler starts no drag (it drags only a
 * bottom sheet), so it cancels the moves and its touch end returns at once. It sets no timer, frame or
 * transition, no SVG, shadow-root or endless animation, no smooth scroll and no request.
 */
async function expectInert(page: Page, sheet: Locator) {
	const { before, moves: seenMoves } = await seen(page);
	for (const [i, at] of seenMoves.entries()) {
		expect(at.boxes, `the modal and its content where they were, at move ${i + 1}`).toEqual(before.boxes);
	}
	await runClockOut(page);
	await expect(sheet, 'still open after the bound, by the page clock').toBeVisible();
	expect((await now(page)).boxes, 'and where it was').toEqual(before.boxes);
}

/**
 * At a bottom sheet: it followed the finger down, sprang back to where it was and is still open.
 *
 * The gesture's speed decides here, so the page keeps the real clock (README, "Writing a 2b test") and
 * runClockOut, which runs the page clock, cannot be used. What the sheet's code sets going on a
 * spring-back is a 200 ms transition of its transform and a 220 ms timer that clears the inline
 * styles; the test waits for the transition (and any other with an end) to be over on the real clock,
 * then looks. A close set on a timer past the spring-back is not waited for (notes, What the harness
 * lacks).
 */
async function expectSprangBack(page: Page, sheet: Locator) {
	const { before, moves: seenMoves } = await seen(page);
	expect(seenMoves.at(-1)!.top, 'it followed the finger down').toBeGreaterThan(before.top);
	await expect.poll(async () => (await now(page)).boxes, 'back where it was').toEqual(before.boxes);
	await expect
		.poll(
			() =>
				page.evaluate(
					() =>
						document
							.getAnimations()
							.filter(
								(a) =>
									a.playState === 'running' &&
									a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY,
							).length,
				),
			{ message: 'no transition or animation with an end still running, on the real clock' },
		)
		.toBe(0);
	await expect(sheet, 'still open').toBeVisible();
	expect((await now(page)).boxes, 'and where it was').toEqual(before.boxes);
}

// A swipe exists only where touch does: the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	for (const sheetOf of ['sort', 'filters'] as const) {
		test(`2b.library.sheet.${sheetOf}.swipe-short-slow at ${vp}: a slow 60 px drag down the header springs back and leaves the sheet open; a centred modal does not move`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			const sheet = await openWatched(page, sheetOf);
			// The page's clock in the test's hands where the gesture must do nothing at any speed.
			if (!bottomSheet(vp)) await page.clock.install();
			// Six 10 px moves 80 ms apart: 0.125 px/ms, no flick.
			const gesture = { dy: 60, moves: 6, everyMs: 80 };
			await swipe(sheet.getByRole('heading', { name: SHEETS[sheetOf].title, exact: true }), gesture);
			// Chromium holds back the moves that stay inside its touch slop (the first, 10 px from the start).
			expect(await reached(page), 'the moves past the touch slop reached the page').toBeGreaterThan(0);
			if (bottomSheet(vp)) await expectSprangBack(page, sheet);
			else await expectInert(page, sheet);
		});
	}

	test(`2b.library.sheet.filters.swipe-long at ${vp}: a 300 px swipe down the header closes a bottom sheet; a centred modal ignores it`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openWatched(page, 'filters');
		// The page's clock in the test's hands where the gesture must do nothing at any speed.
		if (!bottomSheet(vp)) await page.clock.install();
		// Ten 30 px moves 16 ms apart, as in Phase 6, Experiment 1.
		const gesture = { dy: 300, moves: 10, everyMs: 16 };
		await swipe(sheet.getByRole('heading', { name: 'Filters', exact: true }), gesture);
		expect(await reached(page), 'every move reached the page').toBe(gesture.moves);
		if (bottomSheet(vp)) await expect(sheet).toBeHidden();
		else await expectInert(page, sheet);
	});
}
