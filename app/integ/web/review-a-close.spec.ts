import type { Locator, Page } from '@playwright/test';
import { printing, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	MOUSE_VIEWPORTS,
	press,
	runClockOut,
	scanToReview,
	test,
	VIEWPORTS,
	viewportOf,
} from '../harness/web.ts';

// Every test here looks for something that must not happen (a card sent or stored, the scan lost). The
// page's clock is taken once the review is shown and run out (runClockOut, README.md, "Where the
// expectation is that something does not happen") after the close, Back or Discard, before the look. What
// they set going: the scanner changes its view (Scanner.tsx), and a close closes the dialog (Dialog.tsx);
// no timer of the app's own, no animation; no shadow root or frame; the app stores only through Add's
// request, which `adds` records. None of it is on the README's list of what a turn does not wait for.

/**
 * Azusa's Many Journeys' photo taken and its review "Match found" opened from the list, then the page's
 * clock taken; from the start, every card the page sends to be added.
 */
async function review(page: Page) {
	const adds: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/cards') adds.push(r.url());
	});
	const scanner = await scanToReview(page, 'single-neo-172.jpg');
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	await page.clock.install();
	return { scanner, adds };
}

/** The scanner hidden; opened again, it shows the same review: the scan was kept. */
async function expectKept(page: Page, scanner: Locator) {
	const azusa = await printing('neo', '172');
	await expect(scanner).toBeHidden();
	await press(page.getByRole('button', { name: 'Scan a card' }));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(azusa.name);
}

/** A press on the dimmed backdrop, halfway between the top of the screen and the sheet's top edge. */
async function pressBackdrop(page: Page, scanner: Locator) {
	const box = (await scanner.boundingBox())!;
	const [x, y] = [box.x + box.width / 2, box.y / 2];
	if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.close.button at ${vp}: the review's header button, Back to the list where Close was, goes back to the list, the scan in it as it was; nothing is stored`, async ({
		server,
		open,
	}) => {
		const azusa = await printing('neo', '172');
		const page = await open(server, vp);
		const { scanner, adds } = await review(page);

		await press(scanner.getByRole('button', { name: 'Back to the list' }));

		await runClockOut(page);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Review scans');
		await expect(scanner.getByRole('listitem'), 'its row').toHaveCount(1);
		await expect(scanner.getByRole('listitem')).toContainText(azusa.name);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.close.backdrop at ${vp}: a press on the backdrop of "Match found" only hides the scanner: opened again, it shows the same review; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, adds } = await review(page);

		await pressBackdrop(page, scanner);

		await runClockOut(page);
		await expectKept(page, scanner);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.confident.discard at ${vp}: Discard in "Match found" takes the scan out of the list; with no other scan, the scanner is at its first view; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, adds } = await review(page);

		await press(scanner.getByRole('button', { name: 'Discard' }));

		await runClockOut(page);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Scan');
		await expect(scanner.getByRole('button', { name: /^Review/ }), 'no scan left').toHaveCount(0);
		await expect(scanner.getByRole('listitem'), 'none in the strip').toHaveCount(0);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});
}

// A key exists where a keyboard does: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.review.close.escape at ${vp}: Escape in "Match found" only hides the scanner: opened again, it shows the same review; nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, adds } = await review(page);

		await page.keyboard.press('Escape');

		await runClockOut(page);
		await expectKept(page, scanner);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});
}
