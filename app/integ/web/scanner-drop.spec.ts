import type { Locator, Page } from '@playwright/test';
import { photo, printing, snapshot } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, press, runClockOut, test } from '../harness/web.ts';

// Every drag here is a real one, sent through the DevTools session as a person's drag reaches the page: the
// browser asks the page with dragover events first, and delivers a drop only if the page took the last one.
// `drop.while-working` looks for something that must not happen (the drag taken, the photo taken, a notice).
// It takes the page's clock before the drag and runs it out (runClockOut, README.md, "Where the expectation
// is that something does not happen") before each look. What the drag sets going: the zone's dragover and
// drop handlers (Scanner.tsx), which leave a photo dragged in while another is worked on alone; the zone's
// border transition, had it changed colour; no timer of the app's own, no animation but the spinner, which
// only turns (its end is Infinity); no shadow root or frame. The answer to the first photo's identify is let
// through only after the looks. None of it is on the README's list of what a turn does not wait for.

/**
 * A real drag of a test photo (DevTools `Input.dispatchDragEvent`, the file as a person's drag carries it):
 * it enters the middle of `target` and moves over it. `answer()` is what the page answered the last
 * dragover with: the drop effect it allows (`copy`, the one this drag offers), or `none` when it did not
 * take the drag. `release()` lets go there, and `cancel()` ends the drag.
 */
async function drag(target: Locator, name: string) {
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
	const data = { items: [], files: [photo(name)], dragOperationsMask: 1 };
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data });
	await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data });
	return {
		answer: () => page.evaluate(() => (window as unknown as { dragAnswers: string[] }).dragAnswers.at(-1)),
		release: () => cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at, data }),
		cancel: () => cdp.send('Input.dispatchDragEvent', { type: 'dragCancel', ...at, data }),
	};
}

/** The scanner, opened by its button, at the pick step. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return sheet;
}

/** The drop zone: the dashed box around "Choose a photo". */
const dropZone = (sheet: Locator) => sheet.getByRole('button', { name: 'Choose a photo' }).locator('..');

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

// Drag and drop exists where a mouse is used.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.scanner.drag.over at ${vp}: a JPEG dragged over the drop zone at the pick step is taken there: the dragover is answered with the drop the drag offers, and the zone is highlighted`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sheet = await scanner(page);

		const dragged = await drag(sheet.getByText('One card per photo', { exact: true }), 'single-m11-146.jpg');

		expect(await dragged.answer(), 'the drag taken').toBe('copy');
		await expect.poll(() => highlighted(dropZone(sheet)), 'the zone highlighted').toBe(true);
		await dragged.cancel();
	});

	test(`2b.cards.scanner.drop at ${vp}: a photo dropped on the drop zone is worked on as a chosen one is, and its review appears; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);

		const dragged = await drag(sheet.getByText('One card per photo', { exact: true }), 'single-m11-146.jpg');
		await dragged.release();

		await expect(sheet.getByRole('heading', { level: 2, name: 'Match found' })).toBeVisible();
		await expect(sheet.getByRole('heading', { level: 3, name: titan.name })).toBeVisible();
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});

	test(`2b.cards.scanner.drop.while-working at ${vp}: a photo dragged onto the drop zone while another is worked on is not taken: the zone shows it does not take it, what the scanner shows does not change, nothing more is sent to be identified, no notice; the first photo's review is shown as usual; nothing stored`, async ({
		server,
		open,
	}) => {
		const titan = await printing('m11', '146');
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await scanner(page);
		const identify = await holdIdentify(page);
		// The first photo worked on: its card sent to be identified, and the answer held.
		await sheet.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
		await expect.poll(identify.held).toBe(1);
		const working = sheet.getByRole('img', { name: 'Selected for scanning' });
		const identifying = sheet.getByText('Identifying', { exact: true });
		await expect(identifying).toBeVisible();
		const shown = (await working.getAttribute('src'))!;
		// The page's timers in the test's hands from before the drag: it must set nothing going.
		await page.clock.install();

		const dragged = await drag(working, 'single-zen-21.jpg');

		await runClockOut(page);
		expect(await dragged.answer(), 'the drag not taken').toBe('none');
		expect(await highlighted(dropZone(sheet)), 'the zone not highlighted').toBe(false);
		await dragged.release();
		await runClockOut(page);
		await expect(sheet.getByRole('button', { name: 'OK', exact: true }), 'no notice').toHaveCount(0);
		await expect(working, 'the first photo still shown').toHaveAttribute('src', shown);
		await expect(identifying, 'and still being identified').toBeVisible();
		expect(identify.held(), 'nothing more sent to be identified').toBe(1);
		identify.release();
		await expect(sheet.getByRole('heading', { level: 2 }), "the first photo's review").toHaveText(
			'Match found',
		);
		await expect(sheet.getByRole('heading', { level: 3, name: titan.name })).toBeVisible();
		expect(identify.held(), 'its card the only one sent').toBe(1);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
