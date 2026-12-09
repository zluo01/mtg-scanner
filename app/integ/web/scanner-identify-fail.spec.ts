import type { Locator, Page, Route } from '@playwright/test';
import { photo, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, canBeSeen, expect, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen (the message going before it is dismissed,
// something stored). Each takes the page's clock before the photo and runs it out (runClockOut,
// README.md, "Where the expectation is that something does not happen") before it looks, and looks with
// canBeSeen as well, since toBeVisible() passes a message faded to opacity 0. What the photo
// sets going: it is worked on in the page (Scanner.process: decoded, the card found and straightened, the
// identify sent), the identify fails, and the message is set, to stay until dismissed; no timer of the
// app's own, no animation but the spinner, which only turns (its end is Infinity); no shadow root or
// frame. None of it is on the README's list of what a turn does not wait for.

/** The scanner, opened by its button, at the pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return sheet;
}

/** How the identify request fails, and the message the client's rule gives for it (Phase 5, section 3). */
const FAILURES: [route: string, answer: (r: Route) => Promise<void>, message: string][] = [
	[
		'500-html',
		(r) => r.fulfill({ status: 500, contentType: 'text/html', body: '<html>proxy error</html>' }),
		'Request failed (500)',
	],
	[
		'200-html',
		(r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html>sign in to the wifi</html>' }),
		'Unexpected reply from the server',
	],
	['network', (r) => r.abort('connectionrefused'), 'Network error. Is the server running?'],
];

// Choosing a photo exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const [route, answer, message] of FAILURES) {
		test(`2b.cards.scanner.identify.fail.${route} at ${vp}: the scanner says "Scan failed: ${message}" for its photo, and keeps it on screen until dismissed; nothing stored`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp);
			const stored = snapshot(server);
			const sheet = await scanner(page);
			await page.route('**/api/identify', answer);
			// The page's timers in the test's hands from before the photo: the message must outlast the bound.
			await page.clock.install();

			await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));

			const notice = sheet.getByText(`Scan failed: ${message}`, { exact: true });
			await expect(notice).toBeVisible();
			await runClockOut(page);
			await expect(notice, 'still there after the bound, by the page clock').toBeVisible();
			expect(await canBeSeen(notice), 'and seen by a person').toBe(true);
			expect(snapshot(server), 'nothing stored').toEqual(stored);
		});
	}

	test(`2b.cards.scanner.identify.fail.stopped at ${vp}: with the detector loaded and then the server stopped, a photo is still worked on in the browser and its card sent to be identified; that fails, and "Scan failed: Network error. Is the server running?" stays in the scanner until dismissed; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await scanner(page);
		// The detector loaded: a photo worked on to its review, then discarded.
		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await press(sheet.getByRole('button', { name: 'Discard' }));
		await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
		const stored = snapshot(server);
		// The test stops its server, so the end of the route checks neither the server nor the page.
		await server.stop();
		const tried = page.waitForEvent('requestfailed', (r) => new URL(r.url()).pathname === '/api/identify');
		await page.clock.install();

		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));

		await tried;
		const notice = sheet.getByText('Scan failed: Network error. Is the server running?', { exact: true });
		await expect(notice).toBeVisible();
		await runClockOut(page);
		await expect(notice, 'still there after the bound, by the page clock').toBeVisible();
		expect(await canBeSeen(notice), 'and seen by a person').toBe(true);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
