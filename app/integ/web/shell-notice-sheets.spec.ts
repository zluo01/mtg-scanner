import type { Locator, Page } from '@playwright/test';
import { importCards, photo, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, viewportOf } from '../harness/web.ts';

/** Three rows, two of them printings the index does not know (Phase 6, open decision 20). */
const THREE_ROWS =
	'Count,Name,Edition,Collector Number\n1,Lightning Bolt,2ed,162\n1,Nowhere,zzz,999\n1,Nothing,qqq,1\n';

/** The colour drawn at CSS point (x, y), read back from a screenshot. */
async function drawnAt(page: Page, x: number, y: number): Promise<string> {
	const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
	return page.evaluate(async (b64) => {
		const img = new Image();
		img.src = `data:image/png;base64,${b64}`;
		await img.decode();
		const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
		g.drawImage(img, 0, 0);
		const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
		return `rgb(${r}, ${gr}, ${b})`;
	}, png.toString('base64'));
}

/**
 * Open decision 17, a notice is always on top: the topmost thing at its centre, the open sheet's own
 * notice, and drawn at its own colour (read 5 px inside its left edge at mid-height, past the text).
 */
async function expectOnTop(notice: Locator) {
	await expect(notice).toBeVisible();
	const box = (await notice.boundingBox())!;
	const seen = await notice.evaluate(
		(el, [x, y]) => ({
			colour: getComputedStyle(el).backgroundColor,
			topmost: document.elementFromPoint(x!, y!) === el && el.closest('dialog[open]') !== null,
		}),
		[box.x + box.width / 2, box.y + box.height / 2],
	);
	expect(seen.topmost, 'the topmost element at its centre, inside the open sheet').toBe(true);
	const drawn = await drawnAt(notice.page(), Math.round(box.x + 5), Math.round(box.y + box.height / 2));
	expect(drawn, 'drawn at its own colour').toBe(seen.colour);
}

/** A tap at the phone and the tablet, a click elsewhere, at the centre of `at`, as a finger lands. */
async function pressAt(at: Locator) {
	const page = at.page();
	const box = (await at.boundingBox())!;
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

/**
 * The text of each notice that the next click (or tap) removes, read in the page: those that leave
 * within the click itself, not one that leaves at the end of its own 4 s.
 */
async function removedByNextClick(page: Page) {
	await page.evaluate(() => {
		const w = window as unknown as { removed: string[]; clickAt: number; watching?: boolean };
		w.removed = [];
		w.clickAt = Number.NaN;
		const clicked = () => {
			w.clickAt = performance.now();
		};
		addEventListener('click', clicked, { capture: true, once: true });
		if (w.watching) return;
		w.watching = true;
		new MutationObserver((records) => {
			for (const r of records) {
				if (!(r.target as Element).classList.contains('toast-layer')) continue;
				for (const n of r.removedNodes)
					if (performance.now() - w.clickAt < 50) w.removed.push(n.textContent ?? '');
			}
		}).observe(document.body, { childList: true, subtree: true });
	});
	return async () => [
		...new Set(await page.evaluate(() => (window as unknown as { removed: string[] }).removed)),
	];
}

// The notices, the sheets and a tap or a click exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.toasts.import at ${vp}: a successful import's notice, "Imported 1 row from three-rows.csv" for three rows of which two are unknown, is drawn on top of the open Settings and goes after 4 s`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: 'Settings' }));
		const settings = page.getByRole('dialog', { name: 'Settings' });
		// Whether each copy of the notice is still there a tenth of a second before its 4 s, and at them:
		// timers run in the order they fall due, so the app's own 4 s comes first.
		await page.evaluate(() => {
			const w = window as unknown as { lifetimes: [boolean, boolean][] };
			w.lifetimes = [];
			new MutationObserver((records) => {
				for (const r of records) {
					if (!(r.target as Element).classList.contains('toast-layer')) continue;
					for (const n of r.addedNodes) {
						const life: [boolean, boolean] = [false, true];
						w.lifetimes.push(life);
						setTimeout(() => {
							life[0] = n.isConnected;
						}, 3900);
						setTimeout(() => {
							life[1] = n.isConnected;
						}, 4000);
					}
				}
			}).observe(document.body, { childList: true, subtree: true });
		});

		await settings
			.locator('input[type=file]')
			.setInputFiles({ name: 'three-rows.csv', mimeType: 'text/csv', buffer: Buffer.from(THREE_ROWS) });

		const notice = settings.getByRole('button', { name: 'Imported 1 row from three-rows.csv', exact: true });
		await expectOnTop(notice);
		await expect(notice).toBeHidden();
		// However many copies the page draws (the route states none), each of them.
		await expect
			.poll(async () => {
				const lifetimes = await page.evaluate(
					() => (window as unknown as { lifetimes: [boolean, boolean][] }).lifetimes,
				);
				const said = lifetimes.map(
					([before, at]) => `${before ? 'there' : 'gone'} at 3.9 s, ${at ? 'there' : 'gone'} at 4 s`,
				);
				return [...new Set(said)];
			}, 'every copy of the notice')
			.toEqual(['there at 3.9 s, gone at 4 s']);
	});

	test(`2b.toasts.tap-over-sheet at ${vp}: a notice is drawn on top of an open sheet, one shown before the sheet opened too, and a tap or click on it dismisses that notice only: the card detail, Settings and the scanner stay open and unchanged, nothing under it is pressed`, async ({
		server,
		open,
	}) => {
		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n1,Wings of Aesthir,me2,199\n1,Llanowar Elves,2ed,211\n1,Acclaimed Contender,eld,1\n',
		);
		const kor = await printing('zen', '21');
		const chooser: string[] = [];
		for (const [colorScheme, gone, opened] of [
			['dark', 'Inferno Titan', 'Wings of Aesthir'],
			['light', 'Llanowar Elves', 'Acclaimed Contender'],
		] as const) {
			const page = await open(server, vp, { colorScheme });
			page.on('filechooser', () => chooser.push(colorScheme));
			const detail = page.getByRole('dialog', { name: 'Card details' });

			// A notice up before a sheet opens: drawn on top of the sheet opened while it shows.
			await press(page.locator('main').getByRole('button', { name: gone, exact: true }));
			await press(detail.getByRole('button', { name: 'Delete from library' }));
			await press(detail.getByRole('button', { name: 'Delete', exact: true }));
			await expect(detail).toBeHidden();
			await press(page.locator('main').getByRole('button', { name: opened, exact: true }));
			await expectOnTop(detail.getByRole('button', { name: `Removed ${gone}` }));

			// One raised while the sheet is open, a refused change: on top as well.
			await page.route('**/api/cards/*', (route) => route.abort('connectionrefused'));
			await press(detail.getByRole('button', { name: 'One more copy' }));
			const error = detail.getByRole('button', { name: 'Network error. Is the server running?' });
			await expectOnTop(error);
			await page.unroute('**/api/cards/*');

			// A tap on it: that notice goes, the other stays, the sheet stays as it was.
			// biome-ignore lint/performance/useDomNodeTextContent: Playwright's Locator.innerText, the text a person sees
			const panel = await detail.locator('.sheet-panel').innerText();
			let removed = await removedByNextClick(page);
			await pressAt(error);
			expect(await removed(), 'only the notice tapped').toEqual(['Network error. Is the server running?']);
			await expect(detail).toBeVisible();
			// biome-ignore lint/performance/useDomNodeTextContent: Playwright's Locator.innerText, the text a person sees
			expect(await detail.locator('.sheet-panel').innerText(), 'the detail unchanged').toBe(panel);
			await press(detail.getByRole('button', { name: 'Close' }));
			await expect(detail).toBeHidden();

			// Settings and the import's notice.
			await press(page.getByRole('button', { name: 'Settings' }));
			const settings = page.getByRole('dialog', { name: 'Settings' });
			const file = `tap-${colorScheme}.csv`;
			await settings
				.locator('input[type=file]')
				.setInputFiles({ name: file, mimeType: 'text/csv', buffer: Buffer.from(THREE_ROWS) });
			const imported = settings.getByRole('button', { name: file });
			await expectOnTop(imported);
			// biome-ignore lint/performance/useDomNodeTextContent: Playwright's Locator.innerText, the text a person sees
			const settingsText = await settings.locator('.sheet-panel').innerText();
			removed = await removedByNextClick(page);
			await pressAt(imported);
			expect(await removed(), 'only the notice tapped').toEqual([expect.stringContaining(file)]);
			await expect(settings).toBeVisible();
			// biome-ignore lint/performance/useDomNodeTextContent: Playwright's Locator.innerText, the text a person sees
			expect(await settings.locator('.sheet-panel').innerText(), 'Settings unchanged').toBe(settingsText);
			await press(settings.getByRole('button', { name: 'Close' }));
			await expect(settings).toBeHidden();

			// The scanner and the notice of a card added, which lies over its "Choose a photo" on the phone.
			await press(page.getByRole('button', { name: 'Scan a card' }));
			const scanner = page.getByRole('dialog', { name: 'Scan cards' });
			await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
			await press(scanner.getByRole('button', { name: 'Add', exact: true }));
			const added = scanner.getByRole('button', { name: kor.name });
			await expectOnTop(added);
			removed = await removedByNextClick(page);
			await pressAt(added);
			expect(await removed(), 'only the notice tapped').toEqual([expect.stringContaining(kor.name)]);
			await expect(
				scanner.getByRole('heading', { name: 'Scan', exact: true }),
				'the scanner still open',
			).toBeVisible();
			await page.close();
		}
		expect(chooser, 'no file chooser opened').toEqual([]);
	});
}
