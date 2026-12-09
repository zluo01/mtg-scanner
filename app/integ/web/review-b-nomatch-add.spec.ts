import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { type Printing, photo, printing, rows, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// `nomatch.search.pick` looks for something that must not happen (something stored or sent to be stored).
// It takes the page's clock before its action, once the search has answered (the search's typing waits on
// the page's own timer, which the clock would hold), and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks. What the action sets going: the pick
// becomes the review's draft and the foil switch changes it, at once (ScanReview.tsx); no timer, no
// animation but the spinner, which only turns (its end is Infinity); no shadow root or frame; the app
// stores only through Add's request, which `writes` records. None of it is on the README's list of what a
// turn does not wait for.

/**
 * A scan the index does not recognise (the server's real answer for single-m11-146.jpg with only its
 * confidence set to NO_MATCH and its similarity to 0.3, as the route's state says), then Search and the
 * card's name typed. The card is Azusa, Lost but Seeking, a name with a comma, and its printing PM21 173s, a
 * collector number with a letter: the review carries what the search gives. Returns the scanner and the
 * printing's row in the search's results, once it is listed.
 */
async function searched(page: Page, azusa: Printing): Promise<{ scanner: Locator; result: Locator }> {
	await page.route('**/api/identify', async (route) => {
		const real = await route.fetch();
		await route.fulfill({
			response: real,
			json: { ...(await real.json()), confidence: 'NO_MATCH', similarity: 0.3 },
		});
	});
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Not recognised');
	await press(scanner.getByRole('button', { name: 'Search', exact: true }));
	await scanner.getByRole('searchbox').fill(azusa.name);
	const result = scanner.getByRole('listitem').getByRole('button', { name: label(azusa) });
	await expect(result).toBeVisible();
	return { scanner, result };
}

/** A printing's label, as the review and the search show it. */
const label = (p: { set_code: string; collector_number: string }) =>
	`${p.set_code.toUpperCase()} ${p.collector_number}`;

/** Every request the page sends from now on that could store something: any but a GET and the identify. */
function writes(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		const { pathname } = new URL(r.url());
		if (pathname.startsWith('/api/') && r.method() !== 'GET' && pathname !== '/api/identify')
			sent.push(`${r.method()} ${pathname}`);
	});
	return sent;
}

// Search, typing, a result, the foil switch and Add exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.nomatch.search.pick at ${vp}: after "Not recognised", the printing picked in the card search becomes the review's printing, exactly as the index has it, with Add offered and foil still settable; nothing stored`, async ({
		server,
		open,
	}) => {
		const azusa = await printing('pm21', '173s');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const { scanner, result } = await searched(page, azusa);
		const sent = writes(page);
		// The clock is taken once the search has answered: its typing waits on the page's own timer.
		await page.clock.install();

		await press(result);

		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Card chosen');
		await expect(scanner.getByRole('heading', { level: 3 }), 'the pick').toHaveText(azusa.name);
		await expect(scanner.getByText(label(azusa), { exact: true }), 'its set and number').toBeVisible();
		await expect(scanner.getByRole('button', { name: 'Add', exact: true }), 'Add offered').toBeEnabled();
		const foil = scanner.getByRole('button', { name: /^(Not foil|Foil)$/ });
		await expect(foil).toHaveAttribute('aria-pressed', 'false');
		await press(foil);
		await expect(foil, 'foil still settable').toHaveAttribute('aria-pressed', 'true');
		await runClockOut(page);
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.review.nomatch.add at ${vp}: Add on the printing chosen after "Not recognised", in foil, stores the card as that printing, foil, with its photo (201)`, async ({
		server,
		open,
	}) => {
		const azusa = await printing('pm21', '173s');
		const page = await open(server, vp);
		const { scanner, result } = await searched(page, azusa);
		await press(result);
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Card chosen');
		await press(scanner.getByRole('button', { name: 'Not foil' }));
		await expect(scanner.getByRole('button', { name: 'Foil', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);

		const sent = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		const reply = await sent;

		expect(reply.status()).toBe(201);
		const id = new URL(reply.url()).searchParams.get('card_id');
		expect((await reply.json()).merged, 'a new card').toBe(false);
		expect(
			rows(server).map((r) => [
				r.card_id,
				r.scryfall_id,
				r.name,
				r.set_code,
				r.collector_number,
				r.foil,
				r.count,
			]),
			'one row: that printing, foil, named from the index',
		).toEqual([[id, azusa.scryfall_id, azusa.name, 'pm21', '173s', 1, 1]]);
		const sentPhoto = reply.request().postDataBuffer();
		// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
		expect(
			sentPhoto && fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(sentPhoto),
			'its photo, as sent, under its card id',
		).toBe(true);
	});
}
