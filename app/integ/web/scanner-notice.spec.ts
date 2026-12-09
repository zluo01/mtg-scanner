import type { Locator, Page } from '@playwright/test';
import { photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, canBeSeen, expect, press, runClockOut, test } from '../harness/web.ts';

// `choose.empty-scene`, `choose.several` and `choose.not-image` look for something that must not happen (the
// message going before it is dismissed, a card sent or stored). Each takes the page's clock before the photo
// and runs it out (runClockOut, README.md, "Where the expectation is that something does not happen") before
// it looks, and looks with canBeSeen as well, since toBeVisible() passes a message faded to opacity 0. What
// the photo sets going: it is worked on in the page (Scanner.process: decoded, the cards looked for) and the
// message is set, to stay until dismissed; no timer of the app's own, no animation but the spinner, which
// only turns (its end is Infinity); no shadow root or frame. None of it is on the README's list of what a
// turn does not wait for.

/** The scanner, opened by its button, at the pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return sheet;
}

/** The identify requests the page sends from now on. */
function identifies(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/identify') sent.push(r.url());
	});
	return sent;
}

/** The notice under the drop zone: the innermost block holding its OK. */
const noticeOf = (sheet: Locator) =>
	sheet
		.locator('div')
		.filter({ has: sheet.page().getByRole('button', { name: 'OK', exact: true }) })
		.last();

// Choosing a photo exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.choose.empty-scene at ${vp}: a photo with no card shows "No card found", which stays until dismissed; nothing is sent to be identified; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);
		const sent = identifies(page);
		// The page's timers in the test's hands from before the photo: the notice must outlast the bound.
		await page.clock.install();

		await sheet.locator('input[type=file]').setInputFiles(photo('empty.jpg'));

		const notice = sheet.getByText(/^No card found/);
		await expect(notice).toBeVisible();
		await runClockOut(page);
		await expect(notice, 'still there after the bound, by the page clock').toBeVisible();
		expect(await canBeSeen(notice), 'and seen by a person').toBe(true);
		expect(sent, 'nothing sent to be identified').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.choose.several at ${vp}: a photo in which more than one card is found shows "More than one card found. Scan one card per photo.", which stays until dismissed, at the pick step; nothing is sent to be identified; nothing stored; a photo of one card chosen next is reviewed as usual`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);
		const sent = identifies(page);
		// The page's timers in the test's hands from before the photo: the notice must outlast the bound.
		await page.clock.install();

		// A 2x2 page of cards (README.md, "Photos").
		await sheet.locator('input[type=file]').setInputFiles(photo('binder.jpg'));

		const notice = sheet.getByText('More than one card found. Scan one card per photo.', { exact: true });
		await expect(notice).toBeVisible();
		await runClockOut(page);
		await expect(notice, 'still there after the bound, by the page clock').toBeVisible();
		expect(await canBeSeen(notice), 'and seen by a person').toBe(true);
		await expect(sheet.getByRole('heading', { level: 2 }), 'at the pick step').toHaveText('Scan');
		await expect(sheet.getByRole('button', { name: 'Choose a photo' })).toBeEnabled();
		expect(sent, 'nothing sent to be identified').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);

		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));

		await expect(sheet.getByRole('heading', { level: 2 }), 'its review').toHaveText('Match found');
		await expect(sheet.getByRole('heading', { level: 3, name: titan.name })).toBeVisible();
		expect(sent, 'its card sent to be identified').toHaveLength(1);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.notice.ok at ${vp}: OK dismisses the notice under the drop zone`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await scanner(page);
		await sheet.locator('input[type=file]').setInputFiles(photo('empty.jpg'));
		const notice = sheet.getByText(/^No card found/);
		await expect(notice).toBeVisible();

		await press(sheet.getByRole('button', { name: 'OK', exact: true }));

		await expect(notice).toBeHidden();
		await expect(sheet, 'the scanner still open').toBeVisible();
	});

	test(`2b.cards.scanner.choose.not-image at ${vp}: a file that is not an image, named .jpg, shows a failure message that stays until dismissed; nothing is sent to be identified; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);
		const sent = identifies(page);
		await page.clock.install();

		// Set on the input directly, past the picker's list of image types.
		await sheet.locator('input[type=file]').setInputFiles({
			name: 'not-an-image.jpg',
			mimeType: 'image/jpeg',
			buffer: Buffer.from('This is a text file, not a photo.\n'),
		});

		const notice = noticeOf(sheet);
		await expect(notice, 'a message beside its OK').toHaveText(/\S+.*OK$/s);
		await runClockOut(page);
		await expect(notice, 'still there after the bound, by the page clock').toBeVisible();
		expect(await canBeSeen(notice), 'and seen by a person').toBe(true);
		expect(sent, 'nothing sent to be identified').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.choose.heic at ${vp}: a HEIC photo, told by its type or only by its name, gets a notice that explains HEIC, and is neither worked on nor sent; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);
		const sent = identifies(page);
		const heic = Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic');

		// A HEIC file as a picker gives it: with its type, and with only its name (a browser that knows no
		// type for it leaves the type empty). Playwright's setInputFiles gives a file with no type the type
		// its name suggests, so the file with none is put in the picker from inside the page, as the picker
		// would: the input's files set, then its change event.
		const input = sheet.locator('input[type=file]');
		for (const what of ['image/heic', 'no type']) {
			if (what === 'no type')
				await input.evaluate(
					(el: HTMLInputElement, bytes) => {
						const picked = new DataTransfer();
						picked.items.add(new File([Uint8Array.from(bytes)], 'photo.heic', { type: '' }));
						el.files = picked.files;
						el.dispatchEvent(new Event('change', { bubbles: true }));
					},
					[...heic],
				);
			else await input.setInputFiles({ name: 'photo.heic', mimeType: what, buffer: heic });

			const notice = sheet.getByText(/HEIC/);
			await expect(notice, `${what}: a notice about HEIC`).toBeVisible();
			await expect(
				sheet.getByRole('img', { name: 'Selected for scanning' }),
				`${what}: not shown as worked on`,
			).toHaveCount(0);
			await expect(sheet.getByRole('status'), `${what}: nothing being worked on`).toHaveCount(0);
			await press(sheet.getByRole('button', { name: 'OK', exact: true }));
			await expect(notice).toBeHidden();
		}
		expect(sent, 'nothing sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
