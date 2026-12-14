import type { Locator, Page } from '@playwright/test';
import { importCards, photo, printing, rows, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	assertGridMatchesLibrary,
	choosePhotos,
	expect,
	identifyRequests,
	openScanner,
	press,
	scansDone,
	test,
} from '../harness/web.ts';

/** The strip's scans, in the order taken, as it names them. */
const strip = (sheet: Locator) =>
	sheet.getByRole('list', { name: 'Scans', exact: true }).getByRole('listitem');

/** Azusa's Many Journeys as the scanner names it: the index holds a row per face, so the name is the route's own. */
const AZUSA = "Azusa's Many Journeys";

/** The window focused again: the app loads its library the way a return to it does. */
const comeBack = (page: Page) => page.evaluate(() => dispatchEvent(new Event('focus')));

// Taking photos, the list and Add exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scans.in-a-row at ${vp}: photos taken one after another while the earlier ones are identified all join, in the order taken ("3 photos, 3 being identified"); their cards are sent to be identified one at a time, in that order, each once the one before is answered; nothing stored`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		const page = await open(server, vp);
		const stored = snapshot(server);
		const identify = await identifyRequests(page, { hold: [1, 2, 3] });
		const sheet = await openScanner(page);
		// "Take a photo": the camera's input, as the phone's camera gives a photo to it.
		const camera = sheet.locator('input[type=file][capture]');

		await camera.setInputFiles(photo('single-m11-146.jpg'));
		await expect.poll(() => identify.sent.length, 'the first sent').toBe(1);
		await camera.setInputFiles(photo('single-zen-21.jpg'));
		await camera.setInputFiles(photo('single-neo-172.jpg'));

		await expect(sheet.getByText('3 photos, 3 being identified', { exact: true })).toBeVisible();
		await expect(strip(sheet)).toHaveCount(3);
		expect(identify.sent.length, 'one at a time').toBe(1);
		identify.release(1);
		await expect.poll(() => identify.sent.length, 'the second, once the first is answered').toBe(2);
		await expect(sheet.getByText('3 photos, 2 being identified', { exact: true })).toBeVisible();
		identify.release(2);
		await expect.poll(() => identify.sent.length, 'the third, once the second is answered').toBe(3);
		identify.release(3);
		await expect(sheet.getByText('3 photos', { exact: true }), 'all identified').toBeVisible();
		await expect(strip(sheet), 'in the order taken').toHaveText([titan.name, kor.name, AZUSA]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.choose-several at ${vp}: several photos chosen in one pick all join, in the order picked, and are identified one after another; the list holds them in that order; nothing stored`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);

		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-zen-21.jpg', 'single-neo-172.jpg');

		await scansDone(sheet, 3);
		await expect(sheet.getByText('3 photos', { exact: true }), 'all identified').toBeVisible();
		await expect(strip(sheet), 'in the order picked').toHaveText([titan.name, kor.name, AZUSA]);
		await press(sheet.getByRole('button', { name: 'Review 3' }));
		const listed = sheet.getByRole('listitem');
		await expect(listed).toHaveCount(3);
		for (const [i, name] of [titan.name, kor.name, AZUSA].entries())
			await expect(listed.nth(i)).toContainText(name);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.close-reopen at ${vp}: the scanner closed with scans in it opens again where it was: the list with its rows, and taking photos with its strip and count; one still being identified when it was closed has its result; nothing stored`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		const page = await open(server, vp);
		const stored = snapshot(server);
		const identify = await identifyRequests(page, { hold: [2] });
		let sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-zen-21.jpg');
		await scansDone(sheet, 1);
		await expect.poll(() => identify.sent.length).toBe(2);
		await press(sheet.getByRole('button', { name: 'Review 2' }));
		await expect(sheet.getByRole('listitem').nth(1)).toContainText('Identifying');

		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		identify.release(2);
		await press(page.getByRole('button', { name: 'Scan a card' }));

		sheet = page.getByRole('dialog', { name: 'Scan cards' });
		await expect(sheet.getByRole('heading', { level: 2 }), 'the list, where it was').toHaveText(
			'Review scans',
		);
		const listed = sheet.getByRole('listitem');
		await expect(listed.nth(0)).toContainText(titan.name);
		await expect(listed.nth(1), 'its result, come while closed').toContainText(kor.name);

		await press(sheet.getByRole('button', { name: 'Scan more' }));
		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(sheet).toBeHidden();
		await press(page.getByRole('button', { name: 'Scan a card' }));
		await expect(sheet.getByRole('heading', { level: 2 }), 'taking photos, where it was').toHaveText('Scan');
		await expect(sheet.getByText('2 photos', { exact: true })).toBeVisible();
		await expect(strip(sheet)).toHaveText([titan.name, kor.name]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scans.count at ${vp}: while scans wait, the button that opens the scanner shows how many: the empty library's own button, then the floating one once a card is held; none once every scan is added or discarded`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const main = page.locator('main').getByRole('button', { name: /^Scan a card/ });
		const sheet = await openScanner(page);
		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-zen-21.jpg');
		await scansDone(sheet, 2);
		await press(sheet.getByRole('button', { name: 'Close' }));

		await expect(main, "the empty library's button").toHaveAccessibleName('Scan a card, 2 to review');
		await expect(main).toContainText('2');

		await press(main);
		await press(sheet.getByRole('button', { name: 'Review 2' }));
		await press(sheet.getByRole('listitem').first().getByRole('button'));
		await press(sheet.getByRole('button', { name: 'Add', exact: true }));
		await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Review scans');
		await press(sheet.getByRole('button', { name: 'Close' }));
		const floating = page.getByRole('button', { name: /^Scan a card/ });
		await expect(floating, 'the floating button, a card now held').toHaveAccessibleName(
			'Scan a card, 1 to review',
		);
		await expect(floating).toContainText('1');

		await press(floating);
		await press(sheet.getByRole('listitem').getByRole('button'));
		await press(sheet.getByRole('button', { name: 'Discard' }));
		await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Scan');
		await press(sheet.getByRole('button', { name: 'Close' }));
		await expect(floating, 'no scan waiting').toHaveAccessibleName('Scan a card');
		await expect(floating).toHaveText('');
	});

	test(`2b.cards.scans.two-devices at ${vp}: two devices each with scans: each lists only its own, in its own order, and adds them; the same printing added on both is one card ×2; the library holds every card`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Wings of Aesthir,me2,199\n');
		const first = await open(server, vp);
		const second = await open(server, vp === 'phone' ? '1080p' : 'phone');
		const sheets = await Promise.all([first, second].map((page) => openScanner(page)));
		await Promise.all([
			choosePhotos(sheets[0]!, 'single-m11-146.jpg', 'single-zen-21.jpg'),
			choosePhotos(sheets[1]!, 'single-m11-146.jpg', 'single-neo-172.jpg'),
		]);

		for (const [i, names] of [
			[titan.name, kor.name],
			[titan.name, AZUSA],
		].entries()) {
			const sheet = sheets[i]!;
			await scansDone(sheet, 2);
			await expect(
				sheet.getByText('2 photos', { exact: true }),
				`device ${i + 1}: its own two`,
			).toBeVisible();
			await expect(strip(sheet)).toHaveText(names);
			await press(sheet.getByRole('button', { name: 'Review 2' }));
			await press(sheet.getByRole('button', { name: 'Add 2' }));
			await expect(
				sheet.getByRole('button', { name: 'Added 2 cards' }),
				`device ${i + 1}: added`,
			).toBeVisible();
		}

		const [azusa, wings] = [await printing('neo', '172'), await printing('me2', '199')];
		const held = rows(server).map((r) => [r.scryfall_id, r.count]);
		expect(held.sort(), 'every card; Inferno Titan once, ×2').toEqual(
			[
				[titan.scryfall_id, 2],
				[kor.scryfall_id, 1],
				[wings.scryfall_id, 1],
				[azusa.scryfall_id, 1],
			].sort(),
		);
		// Each screen brought up to date as a return to the app brings it.
		for (const page of [first, second]) {
			await comeBack(page);
			await assertGridMatchesLibrary(page, server);
		}
	});
}
