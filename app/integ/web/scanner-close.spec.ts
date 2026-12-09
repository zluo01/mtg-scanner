import type { Locator, Page } from '@playwright/test';
import { photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

/** The scanner, opened by its button, at the pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return sheet;
}

/** The pick view, with nothing of an earlier photo in it (the judge's B1). */
async function pickView(sheet: Locator) {
	await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Scan');
	await expect(sheet.getByText('One card per photo', { exact: true })).toBeVisible();
	await expect(sheet.getByRole('img', { name: 'Selected for scanning' }), 'no photo').toHaveCount(0);
	await expect(sheet.getByRole('status'), 'nothing being worked on').toHaveCount(0);
	await expect(
		sheet.getByText(
			/Match found|Best guess|Not recognised|More than one card found|No card found|Scan failed/,
		),
		'no review, no notice',
	).toHaveCount(0);
}

/** The identify requests the page sends from now on. */
function identifies(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/identify') sent.push(r.url());
	});
	return sent;
}

/**
 * The detector model held on its way to the page until `release` is called, so that a photo chosen waits
 * while its cards are looked for; `asked` once the page has asked for it (the scanner asks when it opens).
 */
async function holdDetector(page: Page) {
	let release!: () => void;
	const gate = new Promise<void>((go) => {
		release = go;
	});
	let asked!: () => void;
	const requested = new Promise<void>((go) => {
		asked = go;
	});
	await page.route(
		'**/models/card-detector.onnx',
		async (route) => {
			asked();
			await gate;
			await route.continue();
		},
		{ times: 1 },
	);
	return { release, asked: requested };
}

/** Whether every photo the page has begun to decode (the browser's `createImageBitmap`) is decoded. */
async function decodes(page: Page) {
	await page.evaluate(() => {
		const count = { begun: 0, done: 0 };
		const decode = window.createImageBitmap.bind(window) as (...args: unknown[]) => Promise<ImageBitmap>;
		Object.assign(window, { decodes: count });
		window.createImageBitmap = ((...args: unknown[]) => {
			count.begun++;
			return decode(...args).finally(() => count.done++);
		}) as typeof createImageBitmap;
	});
	return () =>
		page.evaluate(() => {
			const { begun, done } = (window as unknown as { decodes: { begun: number; done: number } }).decodes;
			return begun > 0 && done === begun;
		});
}

// Close (X) exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.close.processing at ${vp}: Close pressed while a photo's cards are still being looked for (one card, several cards, no card) abandons it: no card of it is sent to be identified, and the scanner opens again at the pick step with nothing of it; a photo chosen afterwards is reviewed as usual; nothing stored`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sent = identifies(page);

		for (const file of ['single-m11-146.jpg', 'binder.jpg', 'empty.jpg']) {
			// The app started afresh, so that the detector, held on its way, is what the photo waits on.
			await page.reload();
			await ready(page);
			const detector = await holdDetector(page);
			let sheet = await scanner(page);
			await detector.asked;
			const decoded = await decodes(page);
			const before = sent.length;
			await sheet.locator('input[type=file]').setInputFiles(photo(file));
			await expect(sheet.getByRole('status'), `${file}: being worked on`).toBeVisible();
			await expect.poll(decoded, `${file}: decoded, its cards waiting on the detector`).toBe(true);

			await press(sheet.getByRole('button', { name: 'Close' }));

			await expect(sheet, `${file}: closed`).toBeHidden();
			sheet = await scanner(page);
			await pickView(sheet);
			// The detector comes, and the photo closed on is looked at no further: a photo chosen now is the one
			// reviewed, and the only one sent to be identified.
			detector.release();
			await sheet.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
			await expect(
				sheet.getByRole('heading', { level: 3, name: kor.name }),
				`${file}: a later photo`,
			).toBeVisible();
			expect(sent.length - before, `${file}: no card of it sent to be identified`).toBe(1);
			await press(sheet.getByRole('button', { name: 'Discard' }));
			await pickView(sheet);
		}
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.close.identifying at ${vp}: Close while the photo's card is being identified abandons it: an answer that comes after the close, or fails after it, or comes once the scanner is open again, shows nothing, and the scanner is at the pick step; a photo chosen afterwards is reviewed as usual; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		// Every identify request held until the test lets it go on, or fails it.
		const held: ((how: 'on' | 'fail') => void)[] = [];
		await page.route('**/api/identify', async (route) => {
			if ((await new Promise((go) => held.push(go))) === 'on') await route.continue();
			else await route.abort('connectionrefused');
		});
		const identifying = async (sheet: Locator) => {
			await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
			await expect.poll(() => held.length, 'its card sent to be identified').toBe(1);
			await expect(sheet.getByRole('status')).toBeVisible();
		};
		const isIdentify = (r: { url: () => string }) => new URL(r.url()).pathname === '/api/identify';
		let sheet = await scanner(page);

		// The answer arrives after the close.
		await identifying(sheet);
		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		let answered = page.waitForEvent('requestfinished', isIdentify);
		held.shift()!('on');
		await answered;
		sheet = await scanner(page);
		await pickView(sheet);

		// The request fails after the close.
		await identifying(sheet);
		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		const failed = page.waitForEvent('requestfailed', isIdentify);
		held.shift()!('fail');
		await failed;
		sheet = await scanner(page);
		await pickView(sheet);

		// The scanner open again before the answer arrives.
		await identifying(sheet);
		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		sheet = await scanner(page);
		await pickView(sheet);
		answered = page.waitForEvent('requestfinished', isIdentify);
		held.shift()!('on');
		await answered;
		await pickView(sheet);

		// A photo chosen now is worked on as usual.
		await identifying(sheet);
		held.shift()!('on');
		await expect(sheet.getByRole('heading', { level: 2, name: 'Match found' })).toBeVisible();
		await expect(sheet.getByRole('heading', { level: 3, name: titan.name })).toBeVisible();
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
