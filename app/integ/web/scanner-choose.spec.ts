import fs from 'node:fs';
import type { Locator, Page, Request } from '@playwright/test';
import { photo, printing, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** The scanner, opened by its button, at the pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return sheet;
}

/** Every identify request held, never answered; `held` counts them. */
async function holdIdentify(page: Page) {
	let held = 0;
	await page.route('**/api/identify', () => {
		held++;
	});
	return { held: () => held };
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
	test(`2b.cards.scanner.processing at ${vp}: while a chosen photo is worked on, while its cards are looked for and while its card is identified, the scanner shows that photo; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const detector = await holdDetector(page);
		const sheet = await scanner(page);
		await detector.asked;
		const identify = await holdIdentify(page);
		const file = photo('single-m11-146.jpg');
		/** The photo the sheet shows, as the photo chosen; `when` names the stage. */
		const expectPhotoShown = async (when: string) => {
			await expect(sheet.getByRole('status'), `${when}: being worked on`).toBeVisible();
			const shown = sheet.getByRole('img', { name: 'Selected for scanning' });
			await expect(shown, `${when}: the photo shown`).toBeVisible();
			const bytes = await shown.evaluate(async (img: HTMLImageElement) =>
				Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())),
			);
			// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
			expect(Buffer.from(bytes).equals(fs.readFileSync(file)), `${when}: the photo chosen`).toBe(true);
		};

		await sheet.locator('input[type=file]').setInputFiles(file);

		// Its cards being looked for: the detector is still on its way.
		await expectPhotoShown('while its cards are looked for');
		detector.release();
		// Its card being identified: the answer is held.
		await expect.poll(identify.held).toBe(1);
		await expectPhotoShown('while its card is identified');
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.choose.single at ${vp}: a photo of one card goes straight to its review, after one identify request carrying the card's rectified 488x680 JPEG; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);
		const sent: Request[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).pathname === '/api/identify') sent.push(r);
		});

		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));

		await expect(sheet.getByRole('heading', { level: 2 }), 'its review').toHaveText('Match found');
		await expect(sheet.getByRole('heading', { level: 3, name: titan.name })).toBeVisible();
		expect(sent, 'one identify request').toHaveLength(1);
		expect(sent[0]!.headers()['content-type']).toBe('image/jpeg');
		expect(jpegSize(sent[0]!.postDataBuffer()!), 'the rectified card').toEqual([488, 680]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
