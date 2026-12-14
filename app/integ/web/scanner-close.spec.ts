import type { Locator, Page } from '@playwright/test';
import { printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, choosePhotos, expect, openScanner, press, ready, test } from '../harness/web.ts';

/** The identify requests the page sends from now on. */
function identifies(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/identify') sent.push(r.url());
	});
	return sent;
}

/**
 * The page's next find request held on its way to the server until `release` is called, so that a photo chosen
 * waits while its card is looked for; `asked` once the page has sent it (once the photo is shrunk).
 */
async function holdFind(page: Page) {
	let release!: () => void;
	const gate = new Promise<void>((go) => {
		release = go;
	});
	let asked!: () => void;
	const requested = new Promise<void>((go) => {
		asked = go;
	});
	await page.route(
		'**/api/find',
		async (route) => {
			asked();
			await gate;
			await route.continue();
		},
		{ times: 1 },
	);
	return { release, asked: requested };
}

/** The scan's work still under way, as the scanner says it. */
const working = (sheet: Locator) => sheet.getByText('1 photo, 1 being identified', { exact: true });

/** The list's one row, once the photo's work is done. */
async function rowOnceDone(sheet: Locator): Promise<Locator> {
	await expect(sheet.getByText('1 photo', { exact: true }), 'its work done').toBeVisible();
	await press(sheet.getByRole('button', { name: 'Review 1' }));
	return sheet.getByRole('listitem');
}

// Close (X) exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.close.processing at ${vp}: Close pressed while a photo's card is still being looked for (one card, several cards, no card) only hides the scanner: opened again, the photo is still being worked on, and once the server's answer comes its result follows (the card identified, "More than one card found", "No card found"); nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sent = identifies(page);

		for (const [file, result] of [
			['single-m11-146.jpg', titan.name],
			['binder.jpg', 'More than one card found'],
			['empty.jpg', 'No card found'],
		] as const) {
			// The app started afresh, so that the photo is the scanner's only one, and its find held on its way to
			// the server, so that the answer is what the photo waits on.
			await page.reload();
			await ready(page);
			const find = await holdFind(page);
			let sheet = await openScanner(page);
			const before = sent.length;
			await choosePhotos(sheet, file);
			await find.asked;
			await expect(working(sheet), `${file}: being worked on`).toBeVisible();

			await press(sheet.getByRole('button', { name: 'Close' }));

			await expect(sheet, `${file}: closed`).toBeHidden();
			sheet = await openScanner(page);
			await expect(working(sheet), `${file}: still worked on`).toBeVisible();
			find.release();
			const row = await rowOnceDone(sheet);
			await expect(row, `${file}: its result`).toContainText(result);
			expect(sent.length - before, `${file}: sent to be identified only with one card`).toBe(
				file === 'single-m11-146.jpg' ? 1 : 0,
			);
		}
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.close.identifying at ${vp}: Close while the photo's card is being identified only hides the scanner: an answer that comes after the close, or comes once the scanner is open again, is the scan's result; a failure after the close is the scan's state; nothing stored`, async ({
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
		const isIdentify = (r: { url: () => string }) => new URL(r.url()).pathname === '/api/identify';
		/** A photo taken and its card sent to be identified, the answer held; then Close. */
		const closedWhileIdentifying = async () => {
			const sheet = await openScanner(page);
			await choosePhotos(sheet, 'single-m11-146.jpg');
			await expect.poll(() => held.length, 'its card sent to be identified').toBe(1);
			await press(sheet.getByRole('button', { name: 'Close' }));
			await expect(sheet).toBeHidden();
		};
		/** Opened again: the one row, its result; then discarded, for the next case. */
		const expectRow = async (text: string) => {
			const sheet = await openScanner(page);
			const row = await rowOnceDone(sheet);
			await expect(row).toContainText(text);
			await press(row.getByRole('button', { name: 'Discard' }));
		};

		// The answer arrives after the close.
		await closedWhileIdentifying();
		let answered = page.waitForEvent('requestfinished', isIdentify);
		held.shift()!('on');
		await answered;
		let sheet = await openScanner(page);
		let row = await rowOnceDone(sheet);
		await expect(row, 'the answer, its result').toContainText(titan.name);
		await press(row.getByRole('button'));
		await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Match found');
		await press(sheet.getByRole('button', { name: 'Discard' }));

		// The request fails after the close.
		await press(sheet.getByRole('button', { name: 'Close' }));
		await closedWhileIdentifying();
		const failed = page.waitForEvent('requestfailed', isIdentify);
		held.shift()!('fail');
		await failed;
		await expectRow('Scan failed');

		// The scanner open again before the answer arrives.
		await press(page.getByRole('dialog', { name: 'Scan cards' }).getByRole('button', { name: 'Close' }));
		await closedWhileIdentifying();
		sheet = await openScanner(page);
		await expect(working(sheet), 'still being identified').toBeVisible();
		answered = page.waitForEvent('requestfinished', isIdentify);
		held.shift()!('on');
		await answered;
		row = await rowOnceDone(sheet);
		await expect(row, 'the answer, its result').toContainText(titan.name);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
