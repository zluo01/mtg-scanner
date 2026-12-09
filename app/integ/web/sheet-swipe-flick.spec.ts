import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, press, runClockOut, swipe, test } from '../harness/web.ts';

const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n';

/** Where the open sheet is: the boxes of it and everything in it, on the screen. */
const boxes = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('dialog[open], dialog[open] *')].map((el) => {
			const r = el.getBoundingClientRect();
			return `${el.tagName} ${r.x},${r.y} ${r.width}x${r.height}`;
		}),
	);

/** The sort sheet, open from its toolbar button, and where it is. */
async function sortOpen(page: Page) {
	await press(page.getByRole('button', { name: /^Sort:/ }));
	const sheet = page.getByRole('dialog', { name: 'Sort cards' });
	await expect(sheet.getByRole('heading', { name: 'Sort by' })).toBeVisible();
	return { sheet, before: await boxes(page) };
}

// The last part looks for something that must not happen after a 20 px flick (the sheet closing). Its
// outcome holds at any speed (no flick shorter than 24 px closes), so it takes the page's clock before the
// flick and runs it out (runClockOut, README.md, "Where the expectation is that something does not
// happen") before it looks; the first two flicks, whose speed decides, keep the real clock. What a short
// drag sets going: the sheet springs back (Dialog.tsx: a 200 ms transition and a 220 ms timer that clears
// it); no request. None of it is on the README's list of what a turn does not wait for.

// The route is the phone's: a bottom sheet under a finger (the tablet's centred modal ignores the gesture).
test(`2b.sheets.swipe-flick at phone: down the sort sheet's header, 40 px in two moves over 78 ms (0.51 px/ms) springs back, and 60 px in two moves over 84 ms (0.71 px/ms) closes: a flick over 0.6 px/ms past 24 px closes, slower stays; a quick 20 px flick, shorter than 24 px, springs back too`, async ({
	server,
	open,
}) => {
	await importCards(server, LIBRARY);
	const page = await open(server, 'phone');
	// The page sees the events' own time stamps, so the speed is exactly dy / (moves × everyMs). Each move
	// is longer than Chromium's touch slop (about 15 px), so each one reaches the page.
	const slower = { dy: 40, moves: 2, everyMs: 39 };
	const faster = { dy: 60, moves: 2, everyMs: 42 };

	const first = await sortOpen(page);
	await swipe(first.sheet.getByRole('heading', { name: 'Sort by' }), slower);
	await expect.poll(() => boxes(page), '0.51 px/ms: back where it was').toEqual(first.before);
	await expect(first.sheet, '0.51 px/ms: still open').toBeVisible();

	await swipe(first.sheet.getByRole('heading', { name: 'Sort by' }), faster);
	await expect(first.sheet, '0.71 px/ms: closed').toBeHidden();

	// 20 px in one move: quick, and shorter than 24 px. An installed clock also gives the page's events their
	// time stamps (a probe saw a touch's start and end 10 ms apart on the real clock, 50 ms apart on a running
	// page clock, the time the events took to arrive, and 0 ms apart on a paused one). Paused, the page sees
	// the flick as quick as a flick can be, so its speed cannot be what keeps the sheet open.
	const short = await sortOpen(page);
	await page.clock.install();
	await page.clock.pauseAt(await page.evaluate(() => Date.now()));
	await swipe(short.sheet.getByRole('heading', { name: 'Sort by' }), { dy: 20, moves: 1, everyMs: 10 });
	await runClockOut(page);
	await expect(short.sheet, '20 px: still open').toBeVisible();
	expect(await boxes(page), '20 px: back where it was').toEqual(short.before);
});
