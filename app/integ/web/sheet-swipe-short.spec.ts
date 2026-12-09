import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, swipe, test } from '../harness/web.ts';

const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n';

/** Where the open sheet is: its top, and the boxes of it and everything in it, on the screen; null once closed. */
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

/**
 * Phase 5, Visual design: a release past 96 px or a flick over 0.6 px/ms closes the phone's sheet; "anything
 * less springs back". Two slow drags down the Settings header, both short of 96 px and of a flick.
 */
const GESTURES = [
	{ what: '60 px in six moves 80 ms apart (0.125 px/ms)', gesture: { dy: 60, moves: 6, everyMs: 80 } },
	{ what: '90 px in nine moves 80 ms apart (0.125 px/ms)', gesture: { dy: 90, moves: 9, everyMs: 80 } },
];

// The route is the phone's: a bottom sheet under a finger (the tablet's centred modal ignores the gesture).
test(`2b.sheets.swipe-short-springs-back at phone: with Settings open, a slow drag of 60 px, and one of 90 px, down the header each moves the sheet with the finger and lets it spring back, open`, async ({
	server,
	open,
}) => {
	await importCards(server, LIBRARY);
	const page = await open(server, 'phone');
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const sheet = page.getByRole('dialog', { name: 'Settings' });
	const title = sheet.getByRole('heading', { level: 2, name: 'Settings' });
	await expect(title).toBeVisible();
	const before = (await where(page))!;
	// The sheet's top at every move, recorded after the page's own listeners.
	await page.evaluate(() => {
		const tops: number[] = [];
		Object.assign(window, { tops });
		window.addEventListener('touchmove', () =>
			tops.push(document.querySelector('dialog[open]')!.getBoundingClientRect().top),
		);
	});

	for (const { what, gesture } of GESTURES) {
		await page.evaluate(() => {
			(window as unknown as { tops: number[] }).tops.length = 0;
		});
		await swipe(title, gesture);

		const tops = await page.evaluate(() => (window as unknown as { tops: number[] }).tops);
		// Chromium holds back the moves inside its touch slop (about 15 px from the start); the rest arrive.
		expect(tops.length, `${what}: the moves reached the page`).toBeGreaterThan(0);
		expect(tops.at(-1)! - before.top, `${what}: the sheet followed the finger`).toBeCloseTo(gesture.dy, 0);
		await expect
			.poll(async () => (await where(page))?.boxes, `${what}: back where it was, open`)
			.toEqual(before.boxes);
		await expect(sheet, `${what}: still open`).toBeVisible();
	}
});
