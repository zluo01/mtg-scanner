import type { Locator, Page } from '@playwright/test';
import { photo, printing, snapshot } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, press, runClockOut, test } from '../harness/web.ts';

// The second half looks for something that must not happen once the held answer comes (the review of the
// photo closed on). It takes the page's clock before the answer is let through and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") before it looks.
// What the answer sets going: the scanner's work on the photo it abandoned goes on to its check and stops
// (Scanner.process); no timer, no animation but the spinner, which only turns (its end is Infinity). The
// answer has come before the look (the test waits for it). None of it is on the README's list of what a
// turn does not wait for.

/** A request held until `release()`: the page waits on it as on a slow network. */
async function hold(page: Page, url: string) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	let arrived = () => {};
	const waiting = new Promise<void>((resolve) => {
		arrived = resolve;
	});
	await page.route(
		url,
		async (route) => {
			arrived();
			await held;
			await route.continue();
		},
		{ times: 1 },
	);
	return { waiting, release: () => release() };
}

/** The pick step, and none of what a photo leads to (judge's B1: "the pick view"). */
async function expectPickStep(scanner: Locator) {
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Scan');
	await expect(scanner.getByText('One card per photo', { exact: true })).toBeVisible();
	await expect(scanner.getByRole('img', { name: 'Selected for scanning' })).toHaveCount(0);
	for (const shown of [
		'Match found',
		'Best guess',
		'Not recognised',
		'No card found',
		'Scan failed',
		'Working on it',
	])
		await expect(scanner.getByText(shown)).toHaveCount(0);
}

// Escape exists where a keyboard does: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.scanner.closed-while-processing at ${vp}: Escape while the scanner works on a photo abandons it: reopened, also once the photo's work would have finished, the scanner is at its pick step with no review of that photo, no identification of it is asked for, and nothing is stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const identified: string[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).pathname === '/api/identify') identified.push(r.url());
		});
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		const stored = snapshot(server);

		// While it finds the cards: the detector is still on its way, so the photo waits on it.
		const detector = await hold(page, '**/models/card-detector.onnx');
		await press(page.getByRole('button', { name: 'Scan a card' }));
		await detector.waiting;
		await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await expect(scanner.getByText('Finding cards')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(scanner).toBeHidden();
		await press(page.getByRole('button', { name: 'Scan a card' }));
		await expectPickStep(scanner);
		// The detector arrives, and the abandoned photo's work runs out; a photo chosen now is the one reviewed.
		detector.release();
		const kor = await printing('zen', '21');
		await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
		await expect(scanner.getByRole('heading', { name: kor.name })).toBeVisible();
		expect(identified, 'the photo closed on was never sent to be identified').toHaveLength(1);
		await press(scanner.getByRole('button', { name: 'Discard' }));

		// While it identifies the card: the answer is held, and comes once the scanner is open again.
		const identify = await hold(page, '**/api/identify');
		await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await identify.waiting;
		await expect(scanner.getByText('Identifying')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(scanner).toBeHidden();
		await press(page.getByRole('button', { name: 'Scan a card' }));
		await expectPickStep(scanner);
		const answered = page.waitForEvent(
			'requestfinished',
			(r) => new URL(r.url()).pathname === '/api/identify',
		);
		await page.clock.install();
		identify.release();
		await answered;
		await runClockOut(page);
		await expectPickStep(scanner);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
