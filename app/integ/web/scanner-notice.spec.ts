import type { Locator, Page } from '@playwright/test';
import { printing, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	canBeSeen,
	choosePhotos,
	expect,
	openScanner,
	press,
	reviewLast,
	runClockOut,
	test,
} from '../harness/web.ts';

// `choose.empty-scene`, `choose.several` and `choose.not-image` look for something that must not happen (the
// scan's state going before it is acted on, a card sent or stored). Each takes the page's clock once the
// photo's work is done and runs it out (runClockOut, README.md, "Where the expectation is that something
// does not happen") before it looks, and looks with canBeSeen as well, since toBeVisible() passes a text
// faded to opacity 0. What is left going then: the `scan:shown` mark's frame and timer (lib/marks.ts); no
// timer of the app's own, no animation; no shadow root or frame. None of it is on the README's list of what
// a turn does not wait for.

/** The identify requests the page sends from now on. */
function identifies(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/identify') sent.push(r.url());
	});
	return sent;
}

/** Once the photo's work is done ("1 photo"), the list; its one row, with the clock taken and run out. */
async function rowOnceDone(page: Page, sheet: Locator): Promise<Locator> {
	await expect(sheet.getByText('1 photo', { exact: true }), 'its work done').toBeVisible();
	await press(sheet.getByRole('button', { name: 'Review 1' }));
	await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Review scans');
	await page.clock.install();
	await runClockOut(page);
	return sheet.getByRole('listitem');
}

/** The row's buttons, by name. */
const buttonsOf = (row: Locator) =>
	row.getByRole('button').evaluateAll((all) => all.map((b) => b.textContent));

// Choosing a photo exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.choose.empty-scene at ${vp}: a photo with no card is that scan's state: its row says "No card found" with "Fill the frame and keep the card flat.", which stays, and can only be discarded; nothing is sent to be identified; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		const sent = identifies(page);

		await choosePhotos(sheet, 'empty.jpg');

		const row = await rowOnceDone(page, sheet);
		const said = row.getByText('No card found', { exact: true });
		await expect(said, 'still there after the bound, by the page clock').toBeVisible();
		expect(await canBeSeen(said), 'and seen by a person').toBe(true);
		const advice = row.getByText('Fill the frame and keep the card flat.', { exact: true });
		expect(await canBeSeen(advice), 'with what to do about it').toBe(true);
		expect(await buttonsOf(row), 'only Discard').toEqual(['Discard']);
		expect(sent, 'nothing sent to be identified').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.choose.several at ${vp}: a photo in which more than one card is found is that scan's state: its row says "More than one card found" with "Scan one card per photo.", which stays, and can only be discarded; nothing is sent to be identified; nothing stored; a photo of one card chosen next is identified as usual`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		const sent = identifies(page);

		// A 2x2 page of cards (README.md, "Photos").
		await choosePhotos(sheet, 'binder.jpg');

		const row = await rowOnceDone(page, sheet);
		const said = row.getByText('More than one card found', { exact: true });
		await expect(said, 'still there after the bound, by the page clock').toBeVisible();
		expect(await canBeSeen(said), 'and seen by a person').toBe(true);
		const advice = row.getByText('Scan one card per photo.', { exact: true });
		expect(await canBeSeen(advice), 'with what to do about it').toBe(true);
		expect(await buttonsOf(row), 'only Discard').toEqual(['Discard']);
		expect(sent, 'nothing sent to be identified').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);

		await press(sheet.getByRole('button', { name: 'Scan more' }));
		await choosePhotos(sheet, 'single-m11-146.jpg');
		await reviewLast(sheet);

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
		const sheet = await openScanner(page);
		await sheet
			.locator('input[type=file][multiple]')
			.setInputFiles({ name: 'photo.heic', mimeType: 'image/heic', buffer: Buffer.from('heic') });
		const notice = sheet.getByText(/HEIC/);
		await expect(notice).toBeVisible();

		await press(sheet.getByRole('button', { name: 'OK', exact: true }));

		await expect(notice).toBeHidden();
		await expect(sheet, 'the scanner still open').toBeVisible();
	});

	test(`2b.cards.scanner.choose.not-image at ${vp}: a file that is not an image, named .jpg, is that scan's state: its row says "Scan failed" with a message, which stays, with Try again and Discard; nothing is sent to be identified; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		const sent = identifies(page);

		// Set on the input directly, past the picker's list of image types.
		await sheet.locator('input[type=file][multiple]').setInputFiles({
			name: 'not-an-image.jpg',
			mimeType: 'image/jpeg',
			buffer: Buffer.from('This is a text file, not a photo.\n'),
		});

		const row = await rowOnceDone(page, sheet);
		await expect(row, 'a message beside its state').toContainText(/Scan failed\S*\s*\S+/);
		expect(await canBeSeen(row.getByText('Scan failed', { exact: true })), 'seen by a person').toBe(true);
		expect(await buttonsOf(row)).toEqual(['Try again', 'Discard']);
		expect(sent, 'nothing sent to be identified').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.choose.heic at ${vp}: a HEIC photo, told by its type or only by its name, gets a notice that explains HEIC, and is neither taken nor sent; the notice goes when the next photo is taken; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		const sent = identifies(page);
		const heic = Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic');

		// A HEIC file as a picker gives it: with its type, and with only its name (a browser that knows no
		// type for it leaves the type empty). Playwright's setInputFiles gives a file with no type the type
		// its name suggests, so the file with none is put in the picker from inside the page, as the picker
		// would: the input's files set, then its change event.
		const input = sheet.locator('input[type=file][multiple]');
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
			await expect(sheet.getByRole('listitem'), `${what}: not taken`).toHaveCount(0);
			await expect(sheet.getByRole('button', { name: /^Review/ }), `${what}: no scan`).toHaveCount(0);
			await press(sheet.getByRole('button', { name: 'OK', exact: true }));
			await expect(notice).toBeHidden();
		}
		// Left on screen, the notice goes with the next photo taken (one with no card, so nothing is sent).
		await input.setInputFiles({ name: 'photo.heic', mimeType: 'image/heic', buffer: heic });
		await expect(sheet.getByText(/HEIC/)).toBeVisible();
		await choosePhotos(sheet, 'empty.jpg');
		await expect(sheet.getByText(/HEIC/), 'gone with the next photo').toBeHidden();
		await expect(sheet.getByRole('listitem'), 'that photo taken').toHaveCount(1);
		expect(sent, 'nothing sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
