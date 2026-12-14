import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { choosePhotos, expect, press, reviewLast, runClockOut, swipe, test } from '../harness/web.ts';

// The tablet tests look for something that must not happen after the swipe (the centred modal moved or
// closed). Each takes the page's clock before the swipe and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks. What a swipe sets going at the tablet:
// nothing (Dialog.tsx drags only a bottom sheet; a move on something that cannot scroll is only
// prevented); no timer, no animation. None of it is on the README's list of what a turn does not wait for.

/** Inferno Titan in the library: a tile to open, and the floating scan button shown. */
const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n';

/** A sheet opened from a control of the page, once its title is shown. */
async function fromPage(page: Page, control: Locator, dialog: string, title: string): Promise<Locator> {
	await press(control);
	const sheet = page.getByRole('dialog', { name: dialog });
	await expect(sheet.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
	return sheet;
}

const scanner = (page: Page) =>
	fromPage(page, page.getByRole('button', { name: 'Scan a card' }), 'Scan cards', 'Scan');

/** The scanner with a photo chosen, once the review the photo leads to is shown. */
async function scanned(page: Page, file: string, shown: string): Promise<Locator> {
	const sheet = await scanner(page);
	await choosePhotos(sheet, file);
	await reviewLast(sheet);
	await expect(sheet.getByRole('heading', { level: 2, name: shown })).toBeVisible();
	await expect(sheet.getByRole('button', { name: 'Discard' })).toBeVisible();
	return sheet;
}

/** Each sheet of the routes, opened as a person opens it. */
const SHEETS: Record<string, (page: Page) => Promise<Locator>> = {
	Scanner: scanner,
	Sort: (page) => fromPage(page, page.getByRole('button', { name: /^Sort:/ }), 'Sort cards', 'Sort by'),
	Filters: (page) => fromPage(page, page.getByRole('button', { name: /^Filters/ }), 'Filters', 'Filters'),
	Settings: (page) =>
		fromPage(page, page.locator('header').getByRole('button', { name: 'Settings' }), 'Settings', 'Settings'),
	ChangePrinting: async (page) => {
		const main = page.locator('main').getByRole('button', { name: 'Inferno Titan', exact: true });
		const sheet = await fromPage(page, main, 'Card details', 'Inferno Titan');
		await press(sheet.getByRole('button', { name: 'Wrong card?' }));
		await expect(sheet.getByRole('heading', { level: 2, name: 'Change printing' })).toBeVisible();
		await expect(sheet.getByRole('listitem').first()).toBeVisible();
		return sheet;
	},
	ScanReview: (page) => scanned(page, 'single-m11-146.jpg', 'Match found'),
};

/** Where the sheet and everything in it are on the screen, in document order. */
type Boxes = string[];
interface Seen {
	before: Boxes;
	top: number;
	/** At every move of the finger: the boxes, and the sheet's top edge. */
	moves: Boxes[];
	tops: number[];
}

/**
 * The sheet watched at every move of a finger from now on, however it would be moved. The listener is
 * the window's, so it runs after every listener of the page's elements.
 */
async function watch(sheet: Locator) {
	await sheet.evaluate((d) => {
		const boxes = () =>
			[d, ...d.querySelectorAll('*')].map((el) => {
				const r = el.getBoundingClientRect();
				return `${el.tagName} ${r.x},${r.y} ${r.width}x${r.height}`;
			});
		const top = () => d.getBoundingClientRect().top;
		const seen = { before: boxes(), top: top(), moves: [] as string[][], tops: [] as number[] };
		Object.assign(window, { seen, boxes });
		window.addEventListener('touchmove', () => {
			seen.moves.push(boxes());
			seen.tops.push(top());
		});
	});
}

const seenOn = (page: Page) => page.evaluate(() => (window as unknown as { seen: Seen }).seen);

/** 300 px down the sheet's title in ten 30 px moves 60 ms apart: 0.5 px/ms, slower than a flick. */
const GESTURE = { dy: 300, moves: 10, everyMs: 60 };

// A swipe exists where touch does; below 640 px the sheet is a bottom sheet: the phone.
for (const [name, openSheet] of Object.entries(SHEETS)) {
	test(`2b.sheets.${name}.close.swipe-phone at phone: a slow 300 px swipe down the header, released past 96 px, moves the bottom sheet with the finger and closes it`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, 'phone');
		const sheet = await openSheet(page);
		await watch(sheet);

		await swipe(sheet.getByRole('heading', { level: 2 }), GESTURE);

		const seen = await seenOn(page);
		expect(seen.moves.length, 'every move reached the page').toBe(GESTURE.moves);
		for (const [i, top] of seen.tops.entries()) {
			expect(top - seen.top, `with the finger at move ${i + 1}`).toBeCloseTo(
				((i + 1) * GESTURE.dy) / GESTURE.moves,
				0,
			);
		}
		await expect(sheet).toBeHidden();
	});
}

// The tablet: touch on a screen wide enough for a centred modal, where the gesture is inert.
for (const name of ['Scanner', 'Settings', 'ChangePrinting']) {
	test(`2b.sheets.${name}.swipe-tablet-inert at tablet: the same 300 px swipe down the header leaves the centred modal and everything in it where they were, open`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, 'tablet');
		const sheet = await SHEETS[name]!(page);
		await watch(sheet);
		// The page's timers and frames in the test's hands from before the swipe: the modal must stay at any
		// speed of the gesture.
		await page.clock.install();

		await swipe(sheet.getByRole('heading', { level: 2 }), GESTURE);

		const seen = await seenOn(page);
		expect(seen.moves.length, 'every move reached the page').toBe(GESTURE.moves);
		for (const [i, boxes] of seen.moves.entries()) {
			expect(boxes, `the modal and its content where they were, at move ${i + 1}`).toEqual(seen.before);
		}
		await runClockOut(page);
		await expect(sheet, 'still open after the bound, by the page clock').toBeVisible();
		const after = await page.evaluate(() => (window as unknown as { boxes: () => Boxes }).boxes());
		expect(after, 'and where it was').toEqual(seen.before);
	});
}
