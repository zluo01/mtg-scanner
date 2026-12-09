import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, runClockOut, swipe, TOUCH_VIEWPORTS, test, VIEWPORTS } from '../harness/web.ts';

/** Eight sets and twelve artists: the filter sheet's body is taller than the sheet and scrolls. */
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

/** The filter sheet's scrolling body: the part between its header and its footer. */
const BODY = '.sheet-panel > .overflow-y-auto';

/*
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against these swipes where the clock is installed (the tablet's centred modal; the scrolled body at
 * both): the sheet's touch handler starts no drag (a centred modal, or a touch inside a scrolled
 * region), so its touch end returns at once; on the scrolled body it lets the moves through to the
 * body. It sets no timer, frame or transition, no SVG, shadow-root or endless animation and no request.
 * The body's own scroll, and a fling of it after the finger lifts, are the browser's and not waited
 * for: the test asserts only that the body scrolled back from 200 px, and the sheet's box, which no
 * scroll of the body moves.
 */
/** The filter sheet, opened from the toolbar. */
async function openFilters(page: Page) {
	await press(page.getByRole('button', { name: /^Filters/ }));
	const sheet = page.getByRole('dialog', { name: 'Filters' });
	await expect(sheet).toBeVisible();
	return sheet;
}

/**
 * The open sheet's box and its body's scroll position, recorded before the gesture and at each touch
 * move (the window's listener runs after the page's own).
 */
async function watch(page: Page) {
	await page.evaluate((body) => {
		const d = document.querySelector('dialog[open]')!;
		const where = () => ({
			sheet: JSON.stringify(d.getBoundingClientRect()),
			scrolled: d.querySelector(body)!.scrollTop,
		});
		const seen = { before: where(), moves: [] as unknown[] };
		Object.assign(window, { seen, where });
		window.addEventListener('touchmove', () => seen.moves.push(where()));
	}, BODY);
}

type Where = { sheet: string; scrolled: number };
const seen = (page: Page) =>
	page.evaluate(() => (window as unknown as { seen: { before: Where; moves: Where[] } }).seen);
const now = (page: Page) => page.evaluate(() => (window as unknown as { where: () => Where }).where());

// A swipe exists only where touch does: the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.library.sheet.filters.swipe-top-of-body at ${vp}: a swipe down from the Color heading, with the body at its top, drags a bottom sheet with the finger and closes it; a centred modal does not move`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await watch(page);
		const modal = VIEWPORTS[vp].viewport.width >= 640;
		// The page's clock in the test's hands where the gesture must do nothing at any speed.
		if (modal) await page.clock.install();
		// 300 px at 0.5 px/ms: past 96 px, slower than a flick.
		const gesture = { dy: 300, moves: 10, everyMs: 60 };
		await swipe(sheet.getByRole('heading', { name: 'Color', exact: true }), gesture);
		const { before, moves } = await seen(page);
		expect(moves.length, 'every move reached the page').toBe(gesture.moves);
		if (!modal) {
			expect(moves.at(-1)!.sheet, 'the sheet followed the finger').not.toEqual(before.sheet);
			await expect(sheet).toBeHidden();
		} else {
			for (const [i, at] of moves.entries()) {
				expect(at.sheet, `the modal where it was, at move ${i + 1}`).toEqual(before.sheet);
			}
			await runClockOut(page);
			await expect(sheet, 'still open after the bound, by the page clock').toBeVisible();
			expect((await now(page)).sheet, 'and where it was').toEqual(before.sheet);
		}
	});

	test(`2b.library.sheet.filters.swipe-scrolled-body at ${vp}: with the body scrolled to 200 px, a 150 px swipe down on the third section's heading scrolls the body back and leaves the sheet where it is`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const sheet = await openFilters(page);
		await sheet.locator(BODY).evaluate((body) => {
			body.scrollTop = 200;
		});
		await watch(page);
		expect((await seen(page)).before.scrolled, 'the body scrolled to 200 px').toBe(200);
		const third = sheet.locator('section').nth(2).getByRole('heading');
		await expect(third, 'the third section').toHaveText('Rarity');
		// The sheet must stay where it is at any speed: the page's clock in the test's hands.
		await page.clock.install();

		const gesture = { dy: 150, moves: 6, everyMs: 16 };
		await swipe(third, gesture);

		const { before, moves } = await seen(page);
		// While the body scrolls, Chromium may join moves together: not every one arrives on its own.
		expect(moves.length, 'the moves reached the page').toBeGreaterThan(0);
		for (const [i, at] of moves.entries()) {
			expect(at.sheet, `the sheet where it was, at move ${i + 1}`).toEqual(before.sheet);
		}
		await expect.poll(async () => (await now(page)).scrolled, 'the body scrolled back up').toBeLessThan(200);
		await runClockOut(page);
		await expect(sheet, 'still open after the bound, by the page clock').toBeVisible();
		expect((await now(page)).sheet, 'and the sheet where it was').toEqual(before.sheet);
	});
}
