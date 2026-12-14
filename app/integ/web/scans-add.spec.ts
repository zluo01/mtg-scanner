import type { Page } from '@playwright/test';
import type { IdentifyResponse } from '../../shared/api.ts';
import { printing, rows } from '../harness/server.ts';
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

/** Every add the page sends from now on held until the test lets it go on (`release(n)`, from 1) or fails it. */
async function holdAdds(page: Page) {
	const waiting: ((how: 'on' | 'fail') => void)[] = [];
	await page.route(
		(url) => url.pathname === '/api/cards',
		async (route) => {
			if ((await new Promise((go) => waiting.push(go))) === 'on') await route.continue();
			else await route.fulfill({ status: 500, json: { error: 'Internal server error', status: 500 } });
		},
	);
	return {
		count: () => waiting.length,
		release: (n: number, how: 'on' | 'fail' = 'on') => waiting[n - 1]!(how),
	};
}

/** Kor Outfitter's answer made a best guess, as the server gives it for a photo it is less sure of. */
const korGuess = (kor: string) => (answer: IdentifyResponse) =>
	answer.candidates[0]?.scryfall_id === kor
		? { ...answer, confidence: 'AMBIGUOUS' as const, similarity: 0.55 }
		: answer;

// The list and "Add N" exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scans.add-all at ${vp}: "Add N" counts the matches and the cards chosen, never a best guess, a scan with no card or one still identified; it adds them one after another through the request a single Add makes, shows how far it is ("Adding 1 of 2"), takes each row away as it is added, and says "Added 2 cards"; the rest stay, the one still identified going on to its result`, async ({
		server,
		open,
	}) => {
		const [titan, kor, azusa] = [
			await printing('m11', '146'),
			await printing('zen', '21'),
			await printing('neo', '172'),
		];
		const page = await open(server, vp);
		const identify = await identifyRequests(page, { hold: [4], change: korGuess(kor.scryfall_id) });
		const sheet = await openScanner(page);
		await choosePhotos(
			sheet,
			'single-m11-146.jpg',
			'single-zen-21.jpg',
			'empty.jpg',
			'single-neo-172.jpg',
			'single-m11-146.jpg',
		);
		await scansDone(sheet, 4);
		await expect.poll(() => identify.sent.length).toBe(4);
		await expect(sheet.getByText('5 photos, 1 being identified', { exact: true })).toBeVisible();
		await press(sheet.getByRole('button', { name: 'Review 5' }));
		const listed = sheet.getByRole('listitem');
		const adds = await holdAdds(page);

		await press(sheet.getByRole('button', { name: 'Add 2' }));

		await expect(sheet.getByRole('button', { name: 'Adding 1 of 2' })).toBeDisabled();
		await expect.poll(adds.count, 'one add at a time').toBe(1);
		adds.release(1);
		await expect(sheet.getByRole('button', { name: 'Adding 2 of 2' })).toBeDisabled();
		await expect(listed, 'the first row gone as it is added').toHaveCount(4);
		await expect(listed.nth(0)).toContainText('Kor Outfitter');
		adds.release(2);
		await expect(sheet.getByRole('button', { name: 'Added 2 cards' }), 'one notice').toBeVisible();
		await expect(listed).toHaveCount(3);
		await expect(listed.nth(0)).toContainText('Best guess');
		await expect(listed.nth(1)).toContainText('No card found');
		await expect(listed.nth(2)).toContainText('Identifying');
		expect(
			rows(server)
				.map((r) => [r.scryfall_id, r.count])
				.sort(),
			'the two matches',
		).toEqual(
			[
				[titan.scryfall_id, 1],
				[azusa.scryfall_id, 1],
			].sort(),
		);
		expect(adds.count(), 'two adds').toBe(2);

		identify.release(4);
		await expect(listed.nth(2), 'its result, come after').toContainText(titan.name);
		await expect(sheet.getByRole('button', { name: 'Add 1' })).toBeEnabled();
	});

	test(`2b.cards.scans.add-all.same-printing at ${vp}: two scans of the same printing are two rows; "Add 2" makes one card ×2, and the list, now empty, is the first view again`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-m11-146.jpg');
		await scansDone(sheet, 2);
		await press(sheet.getByRole('button', { name: 'Review 2' }));
		const listed = sheet.getByRole('listitem');
		await expect(listed).toHaveCount(2);
		for (const i of [0, 1]) await expect(listed.nth(i)).toContainText(titan.name);

		await press(sheet.getByRole('button', { name: 'Add 2' }));

		await expect(sheet.getByRole('button', { name: 'Added 2 cards' })).toBeVisible();
		expect(rows(server).map((r) => [r.scryfall_id, r.count])).toEqual([[titan.scryfall_id, 2]]);
		await expect(sheet.getByRole('heading', { level: 2 }), 'the first view').toHaveText('Scan');
		await expect(sheet.getByRole('button', { name: /^Review/ }), 'no scan left').toHaveCount(0);
	});

	test(`2b.cards.scans.add-all.fail at ${vp}: "Add N" stops at the first add that fails, with the error in a notice: the cards added before it are gone from the list, the one that failed and the rest stay, and no "Added" notice is shown`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-zen-21.jpg', 'single-neo-172.jpg');
		await scansDone(sheet, 3);
		await press(sheet.getByRole('button', { name: 'Review 3' }));
		const listed = sheet.getByRole('listitem');
		await expect(sheet.getByRole('button', { name: 'Add 3' })).toBeEnabled();
		const adds = await holdAdds(page);

		await press(sheet.getByRole('button', { name: 'Add 3' }));
		await expect.poll(adds.count).toBe(1);
		adds.release(1);
		await expect.poll(adds.count).toBe(2);
		adds.release(2, 'fail');

		await expect(sheet.getByRole('button', { name: 'Internal server error', exact: true })).toBeVisible();
		await expect(sheet.getByRole('button', { name: 'Add 2' }), 'the rest staying').toBeEnabled();
		await expect(listed).toHaveCount(2);
		await expect(listed.nth(0)).toContainText('Kor Outfitter');
		await expect(sheet.getByRole('button', { name: /^Added/ })).toHaveCount(0);
		expect(adds.count(), 'stopped there').toBe(2);
		expect(rows(server).map((r) => r.scryfall_id)).toEqual([titan.scryfall_id]);
	});
}
