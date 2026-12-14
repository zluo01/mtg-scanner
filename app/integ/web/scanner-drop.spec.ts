import type { Locator, Page } from '@playwright/test';
import { photo, printing, snapshot } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, openScanner, press, reviewLast, scansDone, test } from '../harness/web.ts';

// Every drag here is a real one, sent through the DevTools session as a person's drag reaches the page: the
// browser asks the page with dragover events first, and delivers a drop only if the page took the last one.

/**
 * A real drag of test photos (DevTools `Input.dispatchDragEvent`, the files as a person's drag carries them):
 * it enters the middle of `target` and moves over it. `answer()` is what the page answered the last
 * dragover with: the drop effect it allows (`copy`, the one this drag offers), or `none` when it did not
 * take the drag. `release()` lets go there, and `cancel()` ends the drag.
 */
async function drag(target: Locator, ...names: string[]) {
	const page = target.page();
	await page.evaluate(() => {
		const answers: string[] = [];
		// The window's listener runs after the page's own handlers, so it sees their answer.
		window.addEventListener('dragover', (e) =>
			answers.push(e.defaultPrevented ? (e.dataTransfer?.dropEffect ?? 'none') : 'none'),
		);
		Object.assign(window, { dragAnswers: answers });
	});
	const box = (await target.boundingBox())!;
	const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	const data = { items: [], files: names.map((name) => photo(name)), dragOperationsMask: 1 };
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data });
	await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data });
	return {
		answer: () => page.evaluate(() => (window as unknown as { dragAnswers: string[] }).dragAnswers.at(-1)),
		release: () => cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at, data }),
		cancel: () => cdp.send('Input.dispatchDragEvent', { type: 'dragCancel', ...at, data }),
	};
}

/** The drop zone: the dashed box around the photo buttons. */
const dropZone = (sheet: Locator) => sheet.getByRole('button', { name: 'Choose photos' }).locator('../..');

/** Whether the drop zone shows itself as taking a drag: its border in the accent colour (styles.css). */
const highlighted = (zone: Locator) =>
	zone.evaluate((el) => {
		const accent = document.createElement('i');
		accent.style.color = 'var(--accent)';
		document.body.append(accent);
		const lit = getComputedStyle(el).borderTopColor === getComputedStyle(accent).color;
		accent.remove();
		return lit;
	});

/** Every identify request held until `release` is called; `held` counts them. */
async function holdIdentify(page: Page) {
	let release!: () => void;
	const gate = new Promise<void>((go) => {
		release = go;
	});
	let held = 0;
	await page.route('**/api/identify', async (route) => {
		held++;
		await gate;
		await route.continue();
	});
	return { release, held: () => held };
}

/** The strip's scans, in the order taken, as it names them. */
const strip = (sheet: Locator) =>
	sheet.getByRole('list', { name: 'Scans', exact: true }).getByRole('listitem');

// Drag and drop exists where a mouse is used.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.scanner.drag.over at ${vp}: a JPEG dragged over the drop zone is taken there: the dragover is answered with the drop the drag offers, and the zone is highlighted`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await openScanner(page);

		const dragged = await drag(sheet.getByText('One card per photo', { exact: true }), 'single-m11-146.jpg');

		expect(await dragged.answer(), 'the drag taken').toBe('copy');
		await expect.poll(() => highlighted(dropZone(sheet)), 'the zone highlighted').toBe(true);
		await dragged.cancel();
	});

	test(`2b.cards.scanner.drop at ${vp}: a photo dropped on the drop zone is worked on as a chosen one is: identified, and its row opens its review; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);

		const dragged = await drag(sheet.getByText('One card per photo', { exact: true }), 'single-m11-146.jpg');
		await dragged.release();

		await reviewLast(sheet);
		await expect(sheet.getByRole('heading', { level: 2, name: 'Match found' })).toBeVisible();
		await expect(sheet.getByRole('heading', { level: 3, name: titan.name })).toBeVisible();
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.drop.while-working at ${vp}: a photo dropped on the drop zone while another is worked on is taken: the zone takes the drag, the photo joins after the first ("2 photos, 2 being identified"), and is sent to be identified only once the first's answer is in; both are identified, in order; nothing stored`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		const identify = await holdIdentify(page);
		// The first photo worked on: its card sent to be identified, and the answer held.
		await sheet.locator('input[type=file][multiple]').setInputFiles(photo('single-m11-146.jpg'));
		await expect.poll(identify.held).toBe(1);

		const dragged = await drag(sheet.getByText('One card per photo', { exact: true }), 'single-zen-21.jpg');

		expect(await dragged.answer(), 'the drag taken').toBe('copy');
		await expect.poll(() => highlighted(dropZone(sheet)), 'the zone highlighted').toBe(true);
		await dragged.release();
		await expect(sheet.getByText('2 photos, 2 being identified', { exact: true })).toBeVisible();
		await expect(strip(sheet), 'after the first').toHaveCount(2);
		expect(identify.held(), 'one identify at a time').toBe(1);
		identify.release();
		await expect(sheet.getByText('2 photos', { exact: true }), 'both identified').toBeVisible();
		expect(identify.held(), 'the second sent after the first').toBe(2);
		await expect(strip(sheet), 'in the order taken').toHaveText([titan.name, kor.name]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.drop.several at ${vp}: several photos dropped at once are all taken, in the order dropped, and identified one after another; nothing stored`, async ({
		server,
		open,
	}) => {
		const [titan, kor] = [await printing('m11', '146'), await printing('zen', '21')];
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);

		const dragged = await drag(
			sheet.getByText('One card per photo', { exact: true }),
			'single-m11-146.jpg',
			'single-zen-21.jpg',
			'single-neo-172.jpg',
		);
		await dragged.release();

		await scansDone(sheet, 3);
		await expect(sheet.getByText('3 photos', { exact: true }), 'all identified').toBeVisible();
		// Azusa's Many Journeys: the index holds a row per face, so the name is the route's own.
		await expect(strip(sheet), 'in the order dropped').toHaveText([
			titan.name,
			kor.name,
			"Azusa's Many Journeys",
		]);
		await press(sheet.getByRole('button', { name: 'Review 3' }));
		await expect(sheet.getByRole('listitem')).toHaveCount(3);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
