import fs from 'node:fs';
import type { Page, Request } from '@playwright/test';
import { photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, choosePhotos, expect, openScanner, reviewLast, test } from '../harness/web.ts';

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

/** Width and height of a JPEG, from its frame header. */
function jpegSize(jpeg: Buffer): [number, number] | null {
	for (let at = 2; at + 9 < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2)) {
		const marker = jpeg[at + 1]!;
		if (jpeg[at] !== 0xff) return null;
		if (marker >= 0xc0 && marker <= 0xc3) return [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
	}
	return null;
}

// Choosing a photo exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scanner.processing at ${vp}: while a chosen photo is worked on, while its card is looked for and while it is identified, the scanner says so ("1 photo, 1 being identified", a spinner on it in the strip) and both photo buttons stay usable; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const find = await holdFind(page);
		const sheet = await openScanner(page);
		let held = 0;
		await page.route('**/api/identify', () => {
			held++;
		});
		const expectWorking = async (when: string) => {
			await expect(sheet.getByText('1 photo, 1 being identified', { exact: true }), when).toBeVisible();
			await expect(sheet.getByRole('listitem').getByRole('status'), `${when}: in the strip`).toBeVisible();
			for (const name of ['Take a photo', 'Choose photos'])
				await expect(sheet.getByRole('button', { name }), `${when}: ${name}`).toBeEnabled();
		};

		await choosePhotos(sheet, 'single-m11-146.jpg');

		await find.asked;
		await expectWorking('while its card is looked for');
		find.release();
		await expect.poll(() => held, 'its card sent to be identified').toBe(1);
		await expectWorking('while it is identified');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.choose.single at ${vp}: a photo of one card is identified in the background, after one find request carrying the photo as a JPEG of the chosen file's own size (under 2048 px, so not shrunk) and one identify request carrying the card's rectified 488x680 JPEG as the server cut it out: the strip shows the card, "1 photo", and its row in the list opens its review; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		const sent: Request[] = [];
		const found: Request[] = [];
		page.on('request', (r) => {
			const { pathname } = new URL(r.url());
			if (pathname === '/api/identify') sent.push(r);
			if (pathname === '/api/find') found.push(r);
		});

		await choosePhotos(sheet, 'single-m11-146.jpg');

		await expect(sheet.getByText('1 photo', { exact: true }), 'its work done').toBeVisible();
		await expect(sheet.getByRole('listitem'), 'the card in the strip').toHaveText(titan.name);
		await expect(sheet.getByRole('heading', { level: 2 }), 'still taking photos').toHaveText('Scan');
		expect(found, 'one find request').toHaveLength(1);
		expect(found[0]!.headers()['content-type']).toBe('image/jpeg');
		const chosen = jpegSize(fs.readFileSync(photo('single-m11-146.jpg')));
		expect(chosen, 'the chosen file is a JPEG').not.toBeNull();
		expect(jpegSize(found[0]!.postDataBuffer()!), 'the photo at its own size').toEqual(chosen);
		expect(sent, 'one identify request').toHaveLength(1);
		expect(sent[0]!.headers()['content-type']).toBe('image/jpeg');
		expect(jpegSize(sent[0]!.postDataBuffer()!), 'the rectified card').toEqual([488, 680]);
		const cutOut = await (await found[0]!.response())!.body();
		expect(sent[0]!.postDataBuffer()!.equals(cutOut), 'the cut-out the server answered').toBe(true);
		await reviewLast(sheet);
		await expect(sheet.getByRole('heading', { level: 2 }), 'its review').toHaveText('Match found');
		await expect(sheet.getByRole('heading', { level: 3, name: titan.name })).toBeVisible();
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
