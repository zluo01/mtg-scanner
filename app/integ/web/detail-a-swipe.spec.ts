import type { Locator, Page } from '@playwright/test';
import { addCard, printing } from '../harness/server.ts';
import { expect, press, swipe, TOUCH_VIEWPORTS, test, VIEWPORTS } from '../harness/web.ts';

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
 * Inferno Titan's detail open, and the sheet watched at every move of a finger, however it would be moved.
 * The listener is the window's, so it runs after every listener of the page's elements.
 */
async function watched(page: Page, name: string): Promise<Locator> {
	await press(page.locator('main').getByRole('button', { name, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name })).toBeVisible();
	await detail.evaluate((d) => {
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
	return detail;
}

const seenOn = (detail: Locator) => detail.page().evaluate(() => (window as unknown as { seen: Seen }).seen);
const boxesNow = (detail: Locator) =>
	detail.page().evaluate(() => (window as unknown as { boxes: () => Boxes }).boxes());

// A swipe exists only where touch does: the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.cards.detail.close.swipe at ${vp}: a 320 px swipe down the header closes a bottom sheet, which follows the finger; a centred modal ignores it`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id);
		const page = await open(server, vp);
		const detail = await watched(page, titan.name);

		// Eight 40 px moves 16 ms apart: 2.5 px/ms, past both the distance and the flick.
		const gesture = { dy: 320, moves: 8, everyMs: 16 };
		await swipe(detail.getByRole('heading', { level: 2, name: titan.name }), gesture);
		const seen = await seenOn(detail);
		expect(seen.moves.length, 'every move reached the page').toBe(gesture.moves);

		if (VIEWPORTS[vp].viewport.width < 640) {
			for (const [i, top] of seen.tops.entries()) {
				expect(top - seen.top, `with the finger at move ${i + 1}`).toBeCloseTo(
					((i + 1) * gesture.dy) / gesture.moves,
					0,
				);
			}
			await expect(detail).toBeHidden();
		} else {
			for (const [i, boxes] of seen.moves.entries()) {
				expect(boxes, `the modal and its content where they were, at move ${i + 1}`).toEqual(seen.before);
			}
			await expect(detail).toBeVisible();
			expect(await boxesNow(detail), 'and after it').toEqual(seen.before);
		}
	});

	test(`2b.cards.detail.swipe.short at ${vp}: a slow 60 px swipe down the header leaves the sheet open: a bottom sheet springs back to where it was; a centred modal does not move`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await addCard(server, titan.scryfall_id);
		const page = await open(server, vp);
		const detail = await watched(page, titan.name);

		// Six 10 px moves 80 ms apart: 0.125 px/ms, under the 96 px and under a flick.
		const gesture = { dy: 60, moves: 6, everyMs: 80 };
		await swipe(detail.getByRole('heading', { level: 2, name: titan.name }), gesture);
		const seen = await seenOn(detail);
		// The browser keeps back a first move that stays within its touch slop (10 px here), for a finger too.
		expect(seen.moves.length, 'the moves past the slop reached the page').toBeGreaterThanOrEqual(
			gesture.moves - 1,
		);

		if (VIEWPORTS[vp].viewport.width < 640) {
			expect(seen.tops.at(-1)! - seen.top, 'it had followed the finger').toBeCloseTo(gesture.dy, 0);
			await expect
				.poll(() => detail.evaluate((d) => d.getBoundingClientRect().top), 'back where it was')
				.toBe(seen.top);
			await expect(detail).toBeVisible();
		} else {
			for (const [i, boxes] of seen.moves.entries()) {
				expect(boxes, `the modal and its content where they were, at move ${i + 1}`).toEqual(seen.before);
			}
			await expect(detail).toBeVisible();
			expect(await boxesNow(detail), 'and after it').toEqual(seen.before);
		}
	});
}
