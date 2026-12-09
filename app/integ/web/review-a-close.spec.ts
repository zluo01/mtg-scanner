import type { Locator, Page } from '@playwright/test';
import { photo, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	MOUSE_VIEWPORTS,
	press,
	runClockOut,
	test,
	VIEWPORTS,
	viewportOf,
} from '../harness/web.ts';

// Every test here looks for something that must not happen (a card sent or stored, the review left in the
// scanner). The page's clock is taken after the scanner opens and before the photo is chosen, and run out
// (runClockOut, README.md, "Where the expectation is that something does not happen") after the close or
// Discard, before the look. What they set going: the scanner abandons the photo and goes back to its pick
// step (Scanner.tsx), and a close closes the dialog (Dialog.tsx); no timer of the app's own, no animation
// but the spinner, which only turns (its end is Infinity); no shadow root or frame; the app stores only
// through Add's request, which `adds` records. None of it is on the README's list of what a turn does not
// wait for.

/**
 * The scanner opened by "Scan a card" and Azusa's Many Journeys' photo chosen, with the page's clock taken in
 * between, its review "Match found" shown; from the start, every card the page sends to be added.
 */
async function review(page: Page) {
	const adds: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/cards') adds.push(r.url());
	});
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await page.clock.install();
	await scanner.locator('input[type=file]').setInputFiles(photo('single-neo-172.jpg'));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	return { scanner, adds };
}

/** The scanner's pick step, with no review of the photo left in it (Phase 6, decisions 13 and 21). */
async function expectPickStep(scanner: Locator) {
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Scan');
	await expect(scanner.getByRole('button', { name: 'Choose a photo' })).toBeEnabled();
	await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'no review').toHaveCount(0);
}

/** The scanner closed; opened again, it is at its pick step: the review was abandoned. */
async function expectAbandoned(page: Page, scanner: Locator) {
	await expect(scanner).toBeHidden();
	await press(page.getByRole('button', { name: 'Scan a card' }));
	await expectPickStep(scanner);
}

/** Every way of closing that exists at every viewport. */
const CLOSES: Record<string, (page: Page, scanner: Locator) => Promise<void>> = {
	button: (_, scanner) => press(scanner.getByRole('button', { name: 'Close' })),
	backdrop: async (page, scanner) => {
		// Halfway between the top of the screen and the sheet's top edge: the dimmed backdrop.
		const box = (await scanner.boundingBox())!;
		const [x, y] = [box.x + box.width / 2, box.y / 2];
		if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
		else await page.mouse.click(x, y);
	},
};

for (const vp of ALL_VIEWPORTS) {
	for (const [how, close] of Object.entries(CLOSES)) {
		test(`2b.cards.review.close.${how} at ${vp}: closing "Match found" (${how === 'button' ? 'the Close button' : 'a press on the backdrop'}) closes the sheet and abandons the review: opened again, the scanner is at its pick step; nothing is stored`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp);
			const { scanner, adds } = await review(page);

			await close(page, scanner);

			await runClockOut(page);
			await expectAbandoned(page, scanner);
			expect(adds, 'no card sent').toEqual([]);
			expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
		});
	}

	test(`2b.cards.review.confident.discard at ${vp}: Discard in "Match found" goes back to the scanner's pick step; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, adds } = await review(page);

		await press(scanner.getByRole('button', { name: 'Discard' }));

		await runClockOut(page);
		await expectPickStep(scanner);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});
}

// A key exists where a keyboard does: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.review.close.escape at ${vp}: Escape in "Match found" closes the sheet and abandons the review: opened again, the scanner is at its pick step; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, adds } = await review(page);

		await page.keyboard.press('Escape');

		await runClockOut(page);
		await expectAbandoned(page, scanner);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});
}
