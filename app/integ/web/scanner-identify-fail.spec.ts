import type { Locator, Page, Route } from '@playwright/test';
import { printing, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	canBeSeen,
	choosePhotos,
	expect,
	openScanner,
	press,
	runClockOut,
	test,
} from '../harness/web.ts';

// Each test looks for something that must not happen (the scan's state going before it is acted on). It
// takes the page's clock once the photo's work is done and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks, and looks with canBeSeen as well. What
// is left going then: the `scan:shown` mark's frame and timer (lib/marks.ts); no timer of the app's own, no
// animation; no shadow root or frame. None of it is on the README's list of what a turn does not wait for.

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

/** Once the photo's work is done, the list's one row: "Scan failed" and `message`, kept, with its two buttons. */
async function expectFailedRow(page: Page, sheet: Locator, message: string) {
	await expect(sheet.getByText('1 photo', { exact: true }), 'its work done').toBeVisible();
	await press(sheet.getByRole('button', { name: 'Review 1' }));
	await page.clock.install();
	await runClockOut(page);
	const row = sheet.getByRole('listitem');
	await expect(row.getByText('Scan failed', { exact: true }), 'still there after the bound').toBeVisible();
	const said = row.getByText(message, { exact: true });
	await expect(said).toBeVisible();
	expect(await canBeSeen(said), 'and seen by a person').toBe(true);
	expect(await row.getByRole('button').evaluateAll((all) => all.map((b) => b.textContent))).toEqual([
		'Try again',
		'Discard',
	]);
}

for (const vp of ALL_VIEWPORTS) {
	for (const [route, answer, message] of FAILURES) {
		test(`2b.cards.scanner.identify.fail.${route} at ${vp}: the scan is that photo's state: its row says "Scan failed" and "${message}", kept until acted on, with Try again and Discard; nothing stored`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp);
			const stored = snapshot(server);
			const sheet = await openScanner(page);
			await page.route('**/api/identify', answer);

			await choosePhotos(sheet, 'single-m11-146.jpg');

			await expectFailedRow(page, sheet, message);
			expect(snapshot(server), 'nothing stored').toEqual(stored);
		});
	}

	test(`2b.cards.scanner.find.fail.stopped at ${vp}: with the scanner open and the server stopped, a photo chosen is shrunk and sent to be found; that fails, and its row says "Scan failed" and "Network error. Is the server running?", kept until acted on; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await openScanner(page);
		const stored = snapshot(server);
		await server.stop();
		const tried = page.waitForEvent('requestfailed', (r) => new URL(r.url()).pathname === '/api/find');

		await choosePhotos(sheet, 'single-m11-146.jpg');

		await tried;
		await expectFailedRow(page, sheet, 'Network error. Is the server running?');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	// The harness cannot start a server again on the port a page is open at (review-b-add-stopped.spec.ts), so
	// the server is unreachable here as a stopped one is: its find request refused by the browser's network.
	test(`2b.cards.scanner.find.fail.retry at ${vp}: a photo whose find is refused as by a stopped server is a failed scan; once the server answers again, Try again finds its card and it is identified, without a reload; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		await page.route('**/api/find', (r) => r.abort('connectionrefused'));

		await choosePhotos(sheet, 'single-m11-146.jpg');
		await expectFailedRow(page, sheet, 'Network error. Is the server running?');
		await page.clock.resume();
		await page.unroute('**/api/find');
		const row = sheet.getByRole('listitem');
		await press(row.getByRole('button', { name: 'Try again' }));

		await expect(row, 'its card found and identified').toContainText(titan.name);
		await press(row.getByRole('button'));
		await expect(sheet.getByRole('heading', { level: 2 }), 'its review').toHaveText('Match found');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
