import { expect, press, runClockOut, swipe, TOUCH_VIEWPORTS, test, VIEWPORTS } from '../harness/web.ts';

/** Where the modal and every element in it are: their boxes on the screen, in document order. */
type Boxes = string[];

// A swipe exists only where touch does: the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.library.sheet.sort.swipe-long at ${vp}: a 300 px swipe down the header closes a bottom sheet; a centred modal ignores it`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: /^Sort:/ }));
		const sheet = page.getByRole('dialog', { name: 'Sort cards' });
		await expect(sheet).toBeVisible();
		// Where the modal and its content are before the swipe and at every move, however they would be
		// moved. The listener is the window's, so it runs after every listener of the page's elements.
		await sheet.evaluate((d) => {
			const boxes = () =>
				[d, ...d.querySelectorAll('*')].map((el) => {
					const r = el.getBoundingClientRect();
					return `${el.tagName} ${r.x},${r.y} ${r.width}x${r.height}`;
				});
			const seen = { before: boxes(), moves: [] as string[][] };
			Object.assign(window, { seen, boxes });
			window.addEventListener('touchmove', () => seen.moves.push(boxes()));
		});
		const modal = VIEWPORTS[vp].viewport.width >= 640;
		// The page's timers and frames in the test's hands, from before the swipe, where the gesture must
		// do nothing at any speed: with the clock installed the page reads an event's time from it, not
		// from the swipe's own time stamps, so the phone, where the speed decides, keeps the real clock.
		if (modal) await page.clock.install();

		// Ten 30 px moves 16 ms apart, as in Phase 6, Experiment 1.
		const gesture = { dy: 300, moves: 10, everyMs: 16 };
		await swipe(sheet.getByRole('heading', { name: 'Sort by' }), gesture);
		const seen = await page.evaluate(
			() => (window as unknown as { seen: { before: Boxes; moves: Boxes[] } }).seen,
		);
		expect(seen.moves.length, 'every move reached the page').toBe(gesture.moves);

		if (!modal) {
			await expect(sheet).toBeHidden();
		} else {
			for (const [i, boxes] of seen.moves.entries()) {
				expect(boxes, `the modal and its content where they were, at move ${i + 1}`).toEqual(seen.before);
			}
			// Let what the swipe set going run out, then look. runClockOut (harness/web.ts) waits for the
			// timers and frames the page's clock runs that are due within the bound from the start of a
			// turn, and for the animations with an end that document.getAnimations() lists as running, and
			// for nothing else: README.md ("Where the expectation is that something does not happen") gives
			// examples of what that leaves out, and why.
			await runClockOut(page);
			await expect(sheet, 'still open after the bound, by the page clock').toBeVisible();
			const after = await page.evaluate(() => (window as unknown as { boxes: () => Boxes }).boxes());
			expect(after, 'and where it was').toEqual(seen.before);
		}
	});
}
