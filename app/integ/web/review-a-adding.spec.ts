import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { addCard, photos, printing, rows, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	assertGridMatchesLibrary,
	choosePhotos,
	expect,
	openScanner,
	press,
	scansDone,
	scanToReview,
	test,
	VIEWPORTS,
	viewportOf,
} from '../harness/web.ts';

/**
 * Every card the page sends to be added held until the test lets it go, as on a slow network; `posts` are
 * the requests the page sent, held or not.
 */
async function holdAdds(page: Page) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const posts: string[] = [];
	await page.route(
		(url) => url.pathname === '/api/cards',
		async (route) => {
			posts.push(route.request().url());
			await held;
			await route.continue();
		},
	);
	return { release: () => release(), posts };
}

/** Closing the scanner: Escape where a keyboard does, a press on the backdrop at a touch screen. */
async function close(page: Page, scanner: Locator) {
	if (VIEWPORTS[viewportOf(page)].hasTouch) {
		// Halfway between the top of the screen and the sheet's top edge: the dimmed backdrop.
		const box = (await scanner.boundingBox())!;
		await page.touchscreen.tap(box.x + box.width / 2, box.y / 2);
	} else await page.keyboard.press('Escape');
}

/** A press on a button that is held: the finger or the click lands on it, and the browser does nothing. */
async function pressHeld(target: Locator) {
	if (VIEWPORTS[viewportOf(target.page())].hasTouch) await target.tap({ force: true });
	else await target.click({ force: true });
}

/** The review's controls while its Add is on its way: all held, Add reading "Adding". */
async function expectHeld(scanner: Locator) {
	await expect(scanner.getByRole('button', { name: 'Adding' })).toBeDisabled();
	for (const name of ['Discard', 'Wrong card', 'Back to the list'])
		await expect(scanner.getByRole('button', { name, exact: true }), name).toBeDisabled();
}

// Add and closing exist at every viewport: Escape where a keyboard does, a press on the backdrop at a touch
// screen (the review's header button goes back to the list, and is held while an Add is on its way).
for (const vp of ALL_VIEWPORTS) {
	const how = VIEWPORTS[vp].hasTouch ? 'a press on the backdrop' : 'Escape';
	test(`2b.cards.review.adding.close at ${vp}: ${how} while the review reads "Adding" closes the scanner at once, and the add still completes: 201, the new card stored with its photo, the grid as /api/library, a notice naming it; opened again, the scanner is at its first view, the scan gone from it`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const page = await open(server, vp);
		const scanner = await scanToReview(page, 'single-zen-21.jpg');
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(kor.name);
		const adds = await holdAdds(page);
		const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		await expect(scanner.getByRole('button', { name: 'Adding' })).toBeDisabled();

		await close(page, scanner);

		await expect(scanner, 'closed at once, before the answer').toBeHidden();
		// No sheet is open now, so the notice is the page's own, in its popover.
		// biome-ignore lint/correctness/noPlaywrightMissingAwait: watched from before the release, awaited below; awaited here it would wait for an add that is held
		const notice = expect(page.locator('[popover]').getByRole('button', { name: kor.name })).toBeVisible();
		adds.release();
		const reply = await answered;
		expect(reply.status()).toBe(201);
		const id = new URL(reply.url()).searchParams.get('card_id')!;
		expect(
			rows(server).map((r) => [r.card_id, r.scryfall_id, r.foil, r.count]),
			'the new card',
		).toEqual([[id, kor.scryfall_id, 0, 1]]);
		expect(photos(server), 'its photo').toEqual([`${id}.jpg`]);
		const sent = reply.request().postDataBuffer();
		// Compared with equals(): a failing toEqual of two photos would print a diff of every byte.
		expect(sent && fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(sent)).toBe(true);
		await notice;
		await assertGridMatchesLibrary(page, server);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		await expect(scanner.getByRole('heading', { level: 2 }), 'opened again: the first view').toHaveText(
			'Scan',
		);
		await expect(scanner.getByRole('button', { name: /^Review/ }), 'no scan left').toHaveCount(0);
	});

	test(`2b.cards.review.adding.reopen at ${vp}: the scanner closed while the review reads "Adding" and opened again before the answer shows the review still adding, Add, Discard, Wrong card and Back to the list held; when the answer comes the card held gains one copy, from one request, and the scan is gone`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		const { card: owner } = await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' });
		const stored = snapshot(server);
		const page = await open(server, vp);
		const scanner = await scanToReview(page, 'single-zen-21.jpg');
		const adds = await holdAdds(page);
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		await expectHeld(scanner);
		await close(page, scanner);
		await expect(scanner).toBeHidden();

		await press(page.getByRole('button', { name: 'Scan a card' }));

		await expect(scanner.getByRole('heading', { level: 2 }), 'its review, opened again').toHaveText(
			'Match found',
		);
		await expectHeld(scanner);
		await pressHeld(scanner.getByRole('button', { name: 'Adding' }));
		const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		adds.release();
		expect((await answered).status()).toBe(201);
		await expect(scanner.getByRole('heading', { level: 2 }), 'added: the first view').toHaveText('Scan');
		await expect(scanner.getByRole('button', { name: kor.name }), 'a notice naming it').toBeVisible();
		await expect(scanner.getByRole('button', { name: /already exists/ }), 'no refusal').toHaveCount(0);
		expect(adds.posts, 'one request').toHaveLength(1);
		expect(
			rows(server).map((r) => [r.card_id, r.count]),
			'the card held, one copy more',
		).toEqual([[owner.card_id, 2]]);
		expect(snapshot(server).photos, 'its own photo, and no other file').toEqual(stored.photos);
	});

	test(`2b.cards.review.adding.back at ${vp}: the review's header button, Back to the list, is held while the review reads "Adding": pressed, it does nothing; when the answer comes the card is added, the review gives way to the list and the scan's row is gone from it, the other staying`, async ({
		server,
		open,
	}) => {
		const [kor, titan] = [await printing('zen', '21'), await printing('m11', '146')];
		const page = await open(server, vp);
		const scanner = await openScanner(page);
		await choosePhotos(scanner, 'single-m11-146.jpg', 'single-zen-21.jpg');
		await scansDone(scanner, 2);
		await press(scanner.getByRole('button', { name: 'Review 2' }));
		await press(scanner.getByRole('listitem').nth(1).getByRole('button'));
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(kor.name);
		const adds = await holdAdds(page);
		await press(scanner.getByRole('button', { name: 'Add', exact: true }));
		const back = scanner.getByRole('button', { name: 'Back to the list' });
		await expect(back, 'held').toBeDisabled();

		await pressHeld(back);

		await expect(scanner.getByRole('heading', { level: 2 }), 'still its review').toHaveText('Match found');
		const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/cards');
		adds.release();
		expect((await answered).status()).toBe(201);
		await expect(scanner.getByRole('heading', { level: 2 }), 'the list').toHaveText('Review scans');
		const listed = scanner.getByRole('listitem');
		await expect(listed, "the scan's row gone").toHaveCount(1);
		await expect(listed).toContainText(titan.name);
		await expect(scanner.getByRole('button', { name: kor.name }), 'a notice naming it').toBeVisible();
		await expect(scanner.getByRole('button', { name: 'Something went wrong' }), 'no failure').toHaveCount(0);
		expect(adds.posts, 'one request').toHaveLength(1);
		expect(rows(server).map((r) => [r.scryfall_id, r.count])).toEqual([[kor.scryfall_id, 1]]);
	});
}
