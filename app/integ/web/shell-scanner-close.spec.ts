import type { Locator, Page } from '@playwright/test';
import { printing, snapshot } from '../harness/server.ts';
import { choosePhotos, expect, MOUSE_VIEWPORTS, openScanner, reviewLast, test } from '../harness/web.ts';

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

// Escape exists where a keyboard does: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.scanner.closed-while-processing at ${vp}: Escape while the scanner works on a photo only hides it: opened again, the photo is still being worked on, while its card is found and while it is identified, and its result follows; it is sent to be identified once; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const identified: string[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).pathname === '/api/identify') identified.push(r.url());
		});
		const stored = snapshot(server);
		const working = (scanner: Locator) =>
			expect(scanner.getByText('1 photo, 1 being identified', { exact: true }), 'still worked on');

		// While its card is found: the detector is still on its way, so the photo waits on it.
		const detector = await hold(page, '**/models/card-detector.onnx');
		const identify = await hold(page, '**/api/identify');
		let scanner = await openScanner(page);
		await detector.waiting;
		await choosePhotos(scanner, 'single-m11-146.jpg');
		await working(scanner).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(scanner).toBeHidden();
		scanner = await openScanner(page);
		await working(scanner).toBeVisible();

		// While its card is identified: the answer is held, and comes while the scanner is hidden.
		detector.release();
		await identify.waiting;
		await page.keyboard.press('Escape');
		await expect(scanner).toBeHidden();
		const answered = page.waitForEvent(
			'requestfinished',
			(r) => new URL(r.url()).pathname === '/api/identify',
		);
		identify.release();
		await answered;
		scanner = await openScanner(page);
		await expect(scanner.getByText('1 photo', { exact: true }), 'its work done').toBeVisible();
		await expect(scanner.getByRole('listitem'), 'its card in the strip').toHaveText(titan.name);
		expect(identified, 'sent to be identified once').toHaveLength(1);
		await reviewLast(scanner);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
