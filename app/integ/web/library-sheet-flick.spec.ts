import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, swipe, test } from '../harness/web.ts';

const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
`;

/**
 * Phase 5, Visual design: a release past 96 px, or a flick faster than 0.6 px/ms over more than 24 px
 * (Phase 6, open decision 25), closes the phone's sheet; anything less springs back. Each gesture
 * starts on the sort sheet's header; the page sees the events' own time stamps, so the speed is
 * exactly dy / (moves × everyMs). Every move is longer than Chromium's touch slop (about 15 px from the
 * start), within which it holds moves back, so each one reaches the page.
 */
const GESTURES = [
	{
		route: 'swipe-flick',
		gesture: { dy: 50, moves: 2, everyMs: 5 },
		closes: true,
		what: '50 px at 5 px/ms closes',
	},
	{
		route: 'swipe-flick-medium',
		gesture: { dy: 60, moves: 3, everyMs: 10 },
		closes: true,
		what: '60 px at 2 px/ms closes',
	},
	{
		route: 'swipe-slow-under-flick',
		gesture: { dy: 60, moves: 3, everyMs: 40 },
		closes: false,
		what: '60 px at 0.5 px/ms, under the flick speed, springs back',
	},
	{
		route: 'swipe-flick-short',
		gesture: { dy: 30, moves: 1, everyMs: 15 },
		closes: true,
		what: '30 px in one move at 2 px/ms, over 24 px, closes',
	},
	{
		route: 'swipe-flick-under-24',
		gesture: { dy: 20, moves: 1, everyMs: 10 },
		closes: false,
		what: '20 px in one move at 2 px/ms, a flick of 24 px or less, leaves the sheet open',
	},
	{
		route: 'swipe-slow-past-96',
		gesture: { dy: 100, moves: 5, everyMs: 50 },
		closes: true,
		what: '100 px at 0.4 px/ms, released past 96 px, closes',
	},
	{
		route: 'swipe-slow-under-96',
		gesture: { dy: 90, moves: 5, everyMs: 50 },
		closes: false,
		what: '90 px at 0.36 px/ms, released short of 96 px, springs back',
	},
];

/** Where the open sheet is: its top and the boxes of it and everything in it, on the screen; null once closed. */
const where = (page: Page) =>
	page.evaluate(() => {
		const d = document.querySelector('dialog[open]');
		if (!d) return null;
		return {
			top: d.getBoundingClientRect().top,
			boxes: [d, ...d.querySelectorAll('*')].map((el) => {
				const r = el.getBoundingClientRect();
				return `${el.tagName} ${r.x},${r.y} ${r.width}x${r.height}`;
			}),
		};
	});

// The routes are the phone's: a bottom sheet under a finger (the tablet's centred modal ignores the gesture).
for (const { route, gesture, closes, what } of GESTURES) {
	test(`2b.library.sheet.sort.${route} at phone: a drag down the header of ${what}`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, 'phone');
		await press(page.getByRole('button', { name: /^Sort:/ }));
		const sheet = page.getByRole('dialog', { name: 'Sort cards' });
		await expect(sheet).toBeVisible();
		const before = (await where(page))!;
		// The sheet's top at every move, recorded after the page's own listeners.
		await page.evaluate(() => {
			const tops: number[] = [];
			Object.assign(window, { tops });
			window.addEventListener('touchmove', () =>
				tops.push(document.querySelector('dialog[open]')!.getBoundingClientRect().top),
			);
		});

		await swipe(sheet.getByRole('heading', { name: 'Sort by' }), gesture);

		const tops = await page.evaluate(() => (window as unknown as { tops: number[] }).tops);
		expect(tops.length, 'every move reached the page').toBe(gesture.moves);
		expect(tops.at(-1), 'the sheet followed the finger').toBeGreaterThan(before.top);
		if (closes) {
			await expect(sheet).toBeHidden();
		} else {
			// The speed decides here, so the page keeps the real clock (README, "Writing a 2b test") and
			// runClockOut, which runs the page clock, cannot be used. What the sheet's code sets going on a
			// spring-back is a 200 ms transition of its transform and a 220 ms timer that clears the inline
			// styles: the test waits for the transition (and any other with an end) to be over on the real
			// clock, then looks a last time. A close set on a timer past the spring-back is not waited for
			// (notes, What the harness lacks).
			await expect
				.poll(async () => (await where(page))?.boxes, 'back where it was, open')
				.toEqual(before.boxes);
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
			expect((await where(page))?.boxes, 'and where it was').toEqual(before.boxes);
		}
	});
}
