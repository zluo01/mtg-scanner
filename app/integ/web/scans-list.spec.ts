import type { Locator, Page } from '@playwright/test';
import type { IdentifyResponse } from '../../shared/api.ts';
import { importCards, printing, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	choosePhotos,
	expect,
	identifyRequests,
	openScanner,
	press,
	scansDone,
	test,
} from '../harness/web.ts';

/** The buttons of a row, by their names. */
const buttonsOf = (row: Locator) =>
	row.getByRole('button').evaluateAll((all) => all.map((b) => b.textContent?.trim() ?? ''));

/** An answer with its confidence set, as the server gives it for a photo it is less sure of. */
const relabel =
	(confidence: IdentifyResponse['confidence'], similarity: number) =>
	(answer: IdentifyResponse): IdentifyResponse => ({ ...answer, confidence, similarity });

/**
 * Every request the page sends from now on that could store something: any but a GET, the find and the
 * identify (neither stores anything).
 */
function writes(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		const { pathname } = new URL(r.url());
		if (
			pathname.startsWith('/api/') &&
			r.method() !== 'GET' &&
			!['/api/find', '/api/identify'].includes(pathname)
		)
			sent.push(`${r.method()} ${pathname}`);
	});
	return sent;
}

// The list and its rows' buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scans.row-states at ${vp}: the list holds a row for each scan in the order taken, its cut-out then its printing or its state: a match (name, set and number, "You already have this card" where it applies), Best guess, Not recognised, No card found, More than one card found, Scan failed and Identifying; a row with a result opens it, No card found and More than one only Discard, Scan failed Try again and Discard, Identifying Discard; "Add 1" takes the match alone; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n');
		const page = await open(server, vp);
		const stored = snapshot(server);
		// The identify requests, in order: Inferno Titan as it is, Kor Outfitter a best guess, Azusa not
		// recognised, Inferno Titan again refused by the network, Kor Outfitter again held.
		const identify = await identifyRequests(page, {
			fail: [4],
			hold: [5],
			change: (answer, n) =>
				n === 2 ? relabel('AMBIGUOUS', 0.55)(answer) : n === 3 ? relabel('NO_MATCH', 0.3)(answer) : answer,
		});
		const sheet = await openScanner(page);

		await choosePhotos(
			sheet,
			'single-m11-146.jpg',
			'single-zen-21.jpg',
			'single-neo-172.jpg',
			'empty.jpg',
			'binder.jpg',
			'single-m11-146.jpg',
			'single-zen-21.jpg',
		);
		await scansDone(sheet, 6);
		await expect.poll(() => identify.sent.length).toBe(5);
		await expect(sheet.getByText('7 photos, 1 being identified', { exact: true })).toBeVisible();
		await press(sheet.getByRole('button', { name: 'Review 7' }));

		const listed = sheet.getByRole('listitem');
		await expect(listed).toHaveCount(7);
		// What each row says, and its buttons: a row with a result is one button, which opens its review.
		const expected: [says: string[], buttons: unknown[]][] = [
			[[titan.name, 'M11 146', 'You already have this card ×1'], [expect.stringContaining(titan.name)]],
			[['Kor Outfitter', 'ZEN 21', 'Best guess'], [expect.stringContaining('Kor Outfitter')]],
			[['Not recognised'], ['Not recognised']],
			[['No card found'], ['Discard']],
			[['More than one card found'], ['Discard']],
			[
				['Scan failed', 'Network error. Is the server running?'],
				['Try again', 'Discard'],
			],
			[['Identifying'], ['Discard']],
		];
		for (const [i, [says, buttons]] of expected.entries()) {
			for (const text of says) await expect(listed.nth(i), `row ${i + 1}`).toContainText(text);
			expect(await buttonsOf(listed.nth(i)), `row ${i + 1}: its buttons`).toEqual(buttons);
			await expect(
				listed.nth(i).getByRole('img', { name: 'Your photo' }),
				`row ${i + 1}: the cut-out`,
			).toHaveCount(i < 3 || i === 5 || i === 6 ? 1 : 0);
		}
		await expect(sheet.getByRole('button', { name: 'Add 1' }), 'the match alone').toBeEnabled();
		// The fifth identify is left held: let go now, it would be sent on as the test's browser closes.
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.review-while-identifying at ${vp}: "Review" pressed while scans are still identified shows them as Identifying, and each row takes its result when it comes, the list staying open; nothing stored`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		const page = await open(server, vp);
		const stored = snapshot(server);
		const identify = await identifyRequests(page, { hold: [1, 2] });
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-zen-21.jpg');
		await expect.poll(() => identify.sent.length).toBe(1);

		await press(sheet.getByRole('button', { name: 'Review 2' }));

		const listed = sheet.getByRole('listitem');
		await expect(listed).toHaveCount(2);
		for (const i of [0, 1]) await expect(listed.nth(i)).toContainText('Identifying');
		await expect(sheet.getByRole('button', { name: 'Add 0' })).toBeDisabled();
		identify.release(1);
		await expect(listed.nth(0)).toContainText(titan.name);
		await expect(listed.nth(1)).toContainText('Identifying');
		await expect.poll(() => identify.sent.length).toBe(2);
		identify.release(2);
		await expect(listed.nth(1)).toContainText(kor.name);
		await expect(sheet.getByRole('heading', { level: 2 }), 'the list still open').toHaveText('Review scans');
		await expect(sheet.getByRole('button', { name: 'Add 2' })).toBeEnabled();
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.correction at ${vp}: a printing picked and Foil set in a best guess's review are kept with the scan: back in the list its row shows the printing picked and Foil, not "Best guess", "Add 1" takes it, and its review opened again says "Card chosen"; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sent = writes(page);
		await identifyRequests(page, { change: relabel('AMBIGUOUS', 0.55) });
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-zen-21.jpg');
		await press(sheet.getByRole('button', { name: 'Review 1' }));
		const row = sheet.getByRole('listitem');
		await expect(row).toContainText('Best guess');
		await expect(
			sheet.getByRole('button', { name: 'Add 0' }),
			'a best guess needs its own look',
		).toBeDisabled();
		await press(row.getByRole('button'));
		await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Best guess');

		await press(sheet.getByRole('button', { name: 'Wrong card' }));
		const pick = sheet.locator('.grid > button').first();
		const [name, label] = await pick
			.locator('p')
			.evaluateAll((ps) => ps.slice(0, 2).map((p) => p.textContent ?? ''));
		await press(pick);
		await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Card chosen');
		await press(sheet.locator('button[aria-pressed]'));
		await press(sheet.getByRole('button', { name: 'Back to the list' }));

		await expect(row, 'the printing picked').toContainText(name!);
		await expect(row).toContainText(label!.replace(/\s+/g, ' ').trim());
		await expect(row, 'and Foil').toContainText('Foil');
		await expect(row).not.toContainText('Best guess');
		await expect(sheet.getByRole('button', { name: 'Add 1' })).toBeEnabled();
		await press(row.getByRole('button'));
		await expect(sheet.getByRole('heading', { level: 2 }), 'kept').toHaveText('Card chosen');
		await expect(sheet.getByRole('heading', { level: 3 })).toHaveText(name!);
		await expect(sheet.locator('button[aria-pressed]')).toHaveAttribute('aria-pressed', 'true');
		expect(sent, 'nothing sent to be stored').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.try-again at ${vp}: Try again on a scan whose identify failed sends the same cut-out again, and the row takes its result; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const identify = await identifyRequests(page, { fail: [1] });
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg');
		await press(sheet.getByRole('button', { name: 'Review 1' }));
		const row = sheet.getByRole('listitem');
		await expect(row).toContainText('Scan failed');

		await press(row.getByRole('button', { name: 'Try again' }));

		await expect(row, 'its result').toContainText(titan.name);
		expect(identify.sent, 'sent twice').toHaveLength(2);
		// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
		expect(identify.sent[1]!.equals(identify.sent[0]!), 'the same cut-out').toBe(true);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.discard-one at ${vp}: Discard on a row takes that scan out of the list, the others staying; one still being identified goes at once and its answer, when it comes, is dropped; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const identify = await identifyRequests(page, { hold: [2] });
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg', 'empty.jpg', 'single-zen-21.jpg');
		await scansDone(sheet, 2);
		await expect.poll(() => identify.sent.length).toBe(2);
		await press(sheet.getByRole('button', { name: 'Review 3' }));
		const listed = sheet.getByRole('listitem');
		await expect(listed).toHaveCount(3);

		await press(listed.nth(1).getByRole('button', { name: 'Discard' }));
		await expect(listed, 'No card found gone').toHaveCount(2);
		await expect(listed.nth(1)).toContainText('Identifying');
		await press(listed.nth(1).getByRole('button', { name: 'Discard' }));
		await expect(listed, 'the scan being identified gone').toHaveCount(1);
		const answered = page.waitForEvent(
			'requestfinished',
			(r) => new URL(r.url()).pathname === '/api/identify',
		);
		identify.release(2);
		await answered;

		await expect(listed, 'its answer dropped').toHaveCount(1);
		await expect(listed.nth(0)).toContainText(titan.name);
		await press(sheet.getByRole('button', { name: 'Scan more' }));
		await expect(sheet.getByText('1 photo', { exact: true })).toBeVisible();
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.discard-all at ${vp}: "Discard all" asks once: Cancel keeps every scan; confirmed, the list is emptied, one still being identified included, and the scanner is at its first view; nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const identify = await identifyRequests(page, { hold: [2] });
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-zen-21.jpg');
		await scansDone(sheet, 1);
		await expect.poll(() => identify.sent.length).toBe(2);
		await press(sheet.getByRole('button', { name: 'Review 2' }));

		await press(sheet.getByRole('button', { name: 'Discard all' }));
		await expect(sheet.getByText('Discard all 2 scans?', { exact: true })).toBeVisible();
		await press(sheet.getByRole('button', { name: 'Cancel' }));
		await expect(sheet.getByRole('listitem'), 'every scan kept').toHaveCount(2);

		await press(sheet.getByRole('button', { name: 'Discard all' }));
		await press(sheet.getByRole('button', { name: 'Discard all' }));

		await expect(sheet.getByRole('heading', { level: 2 }), 'the first view').toHaveText('Scan');
		await expect(sheet.getByRole('button', { name: /^Review/ }), 'no scan left').toHaveCount(0);
		const answered = page.waitForEvent(
			'requestfinished',
			(r) => new URL(r.url()).pathname === '/api/identify',
		);
		identify.release(2);
		await answered;
		await expect(sheet.getByRole('listitem'), 'its answer dropped').toHaveCount(0);
		await expect(sheet.getByRole('button', { name: /^Review/ })).toHaveCount(0);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
