import type { Locator, Page } from '@playwright/test';
import { bounded, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, choosePhotos, expect, ready, openScanner as scanner, test } from '../harness/web.ts';

/** Every card the page sends to be added, from now on. */
function adds(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/cards') sent.push(r.url());
	});
	return sent;
}

/**
 * A photo chosen and its card sent to be identified: the server answers, and the answer is kept from
 * the page, so the scanner is still working on the photo. The function returned lets the answer go.
 */
async function identifiedNotBack(page: Page, sheet: Locator): Promise<() => void> {
	let answered!: () => void;
	const atServer = new Promise<void>((go) => {
		answered = go;
	});
	let release!: () => void;
	const gate = new Promise<void>((go) => {
		release = go;
	});
	await page.route('**/api/identify', async (route) => {
		const response = await route.fetch();
		answered();
		await gate;
		// The page that sent it is gone by then.
		await route.fulfill({ response }).catch(() => {});
	});
	await choosePhotos(sheet, 'single-m11-146.jpg');
	await bounded('the identify request answered by the server', atServer);
	await expect(
		sheet.getByText('1 photo, 1 being identified', { exact: true }),
		'still worked on',
	).toBeVisible();
	return release;
}

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.reload.pick at ${vp}: a reload with the scanner open at its first view brings the app back with no sheet open; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		await scanner(page);

		await page.reload();
		await ready(page);

		await expect(page.locator('dialog[open]'), 'no sheet open').toHaveCount(0);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.reload.processing at ${vp}: a reload while the scanner works on a photo (its card identified by the server, the answer not yet back) brings the app back with no sheet open and the scan gone: the scanner opens again at its first view with no scan; nothing sent to be added, nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sent = adds(page);
		const release = await identifiedNotBack(page, await scanner(page));

		await page.reload();
		await ready(page);
		release();

		await expect(page.locator('dialog[open]'), 'no sheet open').toHaveCount(0);
		const sheet = await scanner(page);
		await expect(sheet.getByText('One card per photo', { exact: true }), 'at its first view').toBeVisible();
		await expect(sheet.getByRole('listitem'), 'no scan').toHaveCount(0);
		await expect(sheet.getByRole('button', { name: /^Review/ }), 'nothing to review').toHaveCount(0);
		expect(sent, 'no card sent to be added').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
