import { photo, snapshot } from '../harness/server.ts';
import { expect, press, runClockOut, swipe, TOUCH_VIEWPORTS, test, VIEWPORTS } from '../harness/web.ts';

// The test looks for something that must not happen (a card sent or stored; at the tablet, the centred modal
// moved or closed). It takes the page's clock after "Scan a card" and before the photo is set, at both
// viewports, and runs it out (runClockOut, README.md, "Where the expectation is that something does not
// happen") before it looks. A swipe of 320 px closes the phone's bottom sheet by its distance (past 96 px)
// at any speed, so the clock, which changes the speed the page reads, does not change what the gesture
// does. What the photo and the swipe set going: the identification and the review (waited for); at the
// phone the sheet sliding out and closing on its `transitionend` or a 200 ms timer (Dialog.tsx), and the
// scanner opened again; at the tablet nothing (Dialog.tsx drags only a bottom sheet; a move on something
// that cannot scroll is only prevented). None of it is on the README's list of what a turn does not wait for.

/** Where the sheet and every element in it are: their boxes on the screen, in document order. */
type Boxes = string[];

// A swipe exists where touch does: the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.cards.review.close.swipe at ${vp}: a 320 px swipe down the header of "Match found" closes the bottom sheet and abandons the review (opened again, the scanner is at its pick step); the centred modal ignores it; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const adds: string[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).pathname === '/api/cards') adds.push(r.url());
		});
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		// The page's clock is the test's from before the photo, at both viewports.
		await page.clock.install();
		await scanner.locator('input[type=file]').setInputFiles(photo('single-neo-172.jpg'));
		const title = scanner.getByRole('heading', { level: 2 });
		await expect(title).toHaveText('Match found');
		// Where the sheet and its content are before the swipe and at every move, however they would be
		// moved. The listener is the window's, so it runs after every listener of the page's elements.
		await scanner.evaluate((d) => {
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

		// Ten 32 px moves 16 ms apart.
		const gesture = { dy: 320, moves: 10, everyMs: 16 };
		await swipe(title, gesture);

		const seen = await page.evaluate(
			() => (window as unknown as { seen: { before: Boxes; moves: Boxes[] } }).seen,
		);
		expect(seen.moves.length, 'every move reached the page').toBe(gesture.moves);
		if (!modal) {
			await expect(scanner).toBeHidden();
			await press(page.getByRole('button', { name: 'Scan a card' }));
			await expect(title, 'opened again: the pick step').toHaveText('Scan');
			await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'no review').toHaveCount(0);
			await runClockOut(page);
		} else {
			for (const [i, boxes] of seen.moves.entries()) {
				expect(boxes, `the modal and its content where they were, at move ${i + 1}`).toEqual(seen.before);
			}
			await runClockOut(page);
			await expect(title, 'the review still open after the bound, by the page clock').toHaveText(
				'Match found',
			);
			const after = await page.evaluate(() => (window as unknown as { boxes: () => Boxes }).boxes());
			expect(after, 'and where it was').toEqual(seen.before);
		}
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});
}
