import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import {
	addCard,
	importCards,
	library,
	photo,
	printing,
	rows,
	type Server,
	snapshot,
} from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// Every test here looks for something that must not happen after Add (something stored, a file written, the
// review going). Each takes the page's clock just before Add and runs it out (runClockOut, README.md, "Where
// the expectation is that something does not happen") before it looks; a notice's own timer, which takes
// it away, runs out with it. What Add sets going: its request, which the server answers, and on an error
// the notice the review shows (ScanReview.tsx, lib/toast.ts); no other timer, no animation but the spinner,
// which only turns (its end is Infinity); no shadow root or frame; the app stores only through Add's
// request, which `add` records. None of it is on the README's list of what a turn does not wait for.

/** The photo folder made read-only (a full disk or a read-only mount has the same effect). */
const readOnlyScans = (server: Server) => fs.chmodSync(path.join(server.dataDir, 'scans'), 0o555);

/** The scanner, with `file` chosen (Foil switched on first, in the scanner, if `foil`), at "Match found". */
async function matchFound(page: Page, file: string, foil = false): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	if (foil) await press(scanner.getByRole('button', { name: 'Not foil' }));
	await scanner.locator('input[type=file]').setInputFiles(photo(file));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	return scanner;
}

/**
 * Add pressed, with the page's clock in the test's hands from just before; the server's reply, and every
 * request the page sends from then on that could store something (any but a GET and the identify).
 */
async function add(page: Page, scanner: Locator) {
	const sent: string[] = [];
	page.on('request', (r) => {
		const { pathname } = new URL(r.url());
		if (pathname.startsWith('/api/') && r.method() !== 'GET' && pathname !== '/api/identify')
			sent.push(`${r.method()} ${pathname}`);
	});
	await page.clock.install();
	const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
	await press(scanner.getByRole('button', { name: 'Add', exact: true }));
	return { reply: await answered, sent };
}

/** The server's error text in a notice in the sheet; then, once the turns are over, the review still there. */
async function expectErrorAndReview(page: Page, scanner: Locator) {
	await expect(
		scanner.getByRole('button', { name: 'Internal server error', exact: true }),
		"the server's error, in a notice in the sheet",
	).toBeVisible();
	await runClockOut(page);
	await expect(scanner.getByRole('heading', { level: 2 }), 'the review stays').toHaveText('Match found');
	await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'ready to add again').toBeEnabled();
}

// Add exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.add.fail.photo-write.owned-nophoto at ${vp}: with the photo folder read-only, Add on a scan of Kor Outfitter, owned x2 without a photo, answers 500 and stores nothing (count, added date and photo flag unchanged); "Internal server error" in a notice in the sheet and the review stays`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n2,Kor Outfitter,zen,21\n');
		readOnlyScans(server);
		const page = await open(server, vp);
		const scanner = await matchFound(page, 'single-zen-21.jpg');
		const stored = snapshot(server);

		const { reply, sent } = await add(page, scanner);

		expect(reply.status()).toBe(500);
		await expectErrorAndReview(page, scanner);
		expect(sent, 'Add sent once, and nothing else').toEqual(['POST /api/cards']);
		expect(snapshot(server), 'the row as it was, count and added date included; no photo').toEqual(stored);
		expect(
			(await library(server)).map((c) => c.has_photo),
			'still no photo',
		).toEqual([false]);
	});

	test(`2b.cards.review.add.fail.photo-write.new at ${vp}: with the photo folder read-only, Add on a scan of Inferno Titan, not owned, answers 500 and leaves no row; "Internal server error" in a notice in the sheet and the review stays`, async ({
		server,
		open,
	}) => {
		readOnlyScans(server);
		const page = await open(server, vp);
		const scanner = await matchFound(page, 'single-m11-146.jpg');

		const { reply, sent } = await add(page, scanner);

		expect(reply.status()).toBe(500);
		await expectErrorAndReview(page, scanner);
		expect(sent, 'Add sent once, and nothing else').toEqual(['POST /api/cards']);
		expect(snapshot(server), 'no row and no photo').toEqual({ rows: [], photos: {} });
	});

	test(`2b.cards.review.add.readonly.owned-photo at ${vp}: with the photo folder read-only, Add on a foil scan of Kor Outfitter, owned in foil with a photo, answers 201 and folds into it (merged, x2): the owner keeps its photo and no file is written`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const owner = (await addCard(server, kor.scryfall_id, { foil: true, photo: 'single-zen-21.jpg' })).card;
		readOnlyScans(server);
		const page = await open(server, vp);
		const photosBefore = snapshot(server).photos;
		const scanner = await matchFound(page, 'single-zen-21.jpg', true);
		await expect(scanner.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);

		const { reply, sent } = await add(page, scanner);

		expect(reply.status()).toBe(201);
		const { merged, card } = await reply.json();
		expect([merged, card.card_id, card.count, card.foil], 'the foil owner, x2').toEqual([
			true,
			owner.card_id,
			2,
			true,
		]);
		await runClockOut(page);
		expect(sent, 'Add sent once, and nothing else').toEqual(['POST /api/cards']);
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[owner.card_id, 2]]);
		expect(snapshot(server).photos, 'its own photo, and no other file').toEqual(photosBefore);
	});
}
