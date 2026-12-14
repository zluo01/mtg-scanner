import type { Locator, Page } from '@playwright/test';
import { printing, type Server, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	MOUSE_VIEWPORTS,
	press,
	runClockOut,
	scanToReview,
	test,
} from '../harness/web.ts';

// Every test here looks for something that must not happen after Back or a close (something stored or sent
// to be stored, the scan lost, the sheet open again). Each takes the page's clock before it and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") before it looks.
// What they set going: the scanner changes its view (Scanner.tsx), the dialog closes (Dialog.tsx), and a
// search on its way is aborted (CardSearch.tsx); no timer of the app's own, no animation but the spinner,
// which only turns (its end is Infinity); no shadow root or frame; the app stores only through Add's
// request, which `writes` records. None of it is on the README's list of what a turn does not wait for.

/**
 * Every request the page sends from now on that could store something: any but a GET, the find and the
 * identify (neither stores anything).
 */
function writes(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		const { pathname } = new URL(r.url());
		if (
			pathname.startsWith('/api/') &&
			r.method() !== 'GET' &&
			!['/api/find', '/api/identify'].includes(pathname)
		)
			sent.push(`${r.method()} ${pathname}`);
	});
	return sent;
}

/**
 * The scan of Kor Outfitter (zen 21), Wrong card pressed: "Pick the printing"; with what was stored and every
 * request sent to be stored from before the photo was chosen.
 */
async function pickThePrinting(page: Page, server: Server) {
	const stored = snapshot(server);
	const sent = writes(page);
	const scanner = await scanToReview(page, 'single-zen-21.jpg');
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	await press(scanner.getByRole('button', { name: 'Wrong card' }));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
	return { scanner, stored, sent };
}

/** Then Search instead: "Find the card", the focus in its field, which holds the card's name. */
async function findTheCard(page: Page, server: Server) {
	const picking = await pickThePrinting(page, server);
	const { scanner } = picking;
	await press(scanner.getByRole('button', { name: 'Search instead' }));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Find the card');
	const field = scanner.getByRole('searchbox');
	await expect(field).toBeFocused();
	await expect(field).toHaveValue((await printing('zen', '21')).name);
	return picking;
}

/** Back in the list once what Back set going has run out: the scan's row, as it was, with no printing picked. */
async function expectListed(page: Page, scanner: Locator) {
	await runClockOut(page);
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Review scans');
	const row = scanner.getByRole('listitem');
	await expect(row).toHaveCount(1);
	await expect(row).toContainText((await printing('zen', '21')).name);
	await expect(row).toContainText('ZEN 21');
}

/**
 * Closed, the scanner is only hidden: once what the close set going has run out, the sheet is still closed,
 * and opened again it shows the scan's review, the scan kept.
 */
async function expectKept(page: Page, scanner: Locator) {
	await expect(scanner, 'the sheet closes').toBeHidden();
	await runClockOut(page);
	await expect(scanner, 'still closed').toBeHidden();
	await press(page.getByRole('button', { name: 'Scan a card' }));
	await expect(scanner.getByRole('heading', { level: 2 }), 'opened again: its review').toHaveText(
		'Match found',
	);
	await expect(scanner.getByRole('heading', { level: 3 })).toHaveText((await printing('zen', '21')).name);
}

// The header's button exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.candidates.close at ${vp}: Back to the list, where Close was, on "Pick the printing" goes back to the list, the scan in it as it was; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await pickThePrinting(page, server);
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Back to the list' }));

		await expectListed(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.search.close at ${vp}: Back to the list, where Close was, on "Find the card", the focus in its field, goes back to the list, the scan in it as it was; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await findTheCard(page, server);
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Back to the list' }));

		await expectListed(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}

// A key exists where a keyboard does: at a touch viewport a person has no Escape key.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.review.candidates.escape at ${vp}: Escape on "Pick the printing" only hides the scanner: opened again, it shows the scan's review; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await pickThePrinting(page, server);
		await page.clock.install();

		await page.keyboard.press('Escape');

		await expectKept(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.search.escape at ${vp}: Escape twice on "Find the card", the focus in its field, hides the scanner (which Escape does is not stated): opened again, it shows the scan's review; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { scanner, stored, sent } = await findTheCard(page, server);
		await page.clock.install();

		await page.keyboard.press('Escape');
		await page.keyboard.press('Escape');

		await expectKept(page, scanner);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
