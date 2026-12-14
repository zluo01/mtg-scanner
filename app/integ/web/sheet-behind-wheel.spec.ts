import type { Locator, Page } from '@playwright/test';
import { importCards, indexOf } from '../harness/server.ts';
import {
	choosePhotos,
	expect,
	MOUSE_VIEWPORTS,
	press,
	reviewLast,
	runClockOut,
	test,
} from '../harness/web.ts';

// The test looks for something that must not happen after a wheel or the End key (the page behind
// scrolled). It takes the page's clock once, before the first sheet opens, and runs it out (runClockOut,
// README.md, "Where the expectation is that something does not happen") before each look. What the actions
// set going: each sheet's opening and closing (Dialog.tsx), the scan and its review (waited for), and the
// browser's own scroll after the wheel or the key, which is not the clock's (the README lists a smooth
// scroll among what a turn does not wait for): for it the test still waits two frames drawn for real, by
// the page's frame function taken before the clock was installed. The rest is not on the README's list.

/** 150 cards of Zendikar from the index, so that the page scrolls far past 600 px at every viewport. */
async function zendikar(): Promise<string> {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 150);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	return `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n`;
}

/** A sheet opened from a control of the page. */
async function opened(page: Page, control: Locator, dialog: string): Promise<Locator> {
	await press(control);
	const sheet = page.getByRole('dialog', { name: dialog });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** The sheets the wheel is tried under (the sort and filter sheets have their own route). */
const SHEETS: Record<string, (page: Page) => Promise<Locator>> = {
	scanner: (page) => opened(page, page.getByRole('button', { name: 'Scan a card' }), 'Scan cards'),
	settings: (page) =>
		opened(page, page.locator('header').getByRole('button', { name: 'Settings' }), 'Settings'),
	// The thirteenth tile, in sight with the page at 600 px.
	'card detail': (page) => opened(page, page.locator('main .grid > button').nth(12), 'Card details'),
};

/** Where the page behind is: its scroll position and the grid's box on the screen. */
const behind = (page: Page) =>
	page.evaluate(() => ({
		scrollY,
		grid: document.querySelector('main .grid')!.getBoundingClientRect().toJSON(),
	}));

interface Seen {
	/** The page's scroll position at every scroll from now on. */
	scrolls: number[];
	/** The wheels and the released keys that have reached the page. */
	wheels: number;
	keys: number;
}

/** Record what reaches the page and every scroll it takes, from now on. */
const record = (page: Page) =>
	page.evaluate(() => {
		const seen = { scrolls: [] as number[], wheels: 0, keys: 0 };
		Object.assign(window, { seen });
		window.addEventListener('scroll', () => seen.scrolls.push(scrollY));
		window.addEventListener('wheel', () => seen.wheels++, { passive: true });
		window.addEventListener('keyup', () => seen.keys++);
	});
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: Seen }).seen);

/**
 * Two frames drawn: a scroll the input started has been applied to the page by then. The frames are the
 * browser's, through the page's own `requestAnimationFrame` taken before the clock (`drawn`, below).
 */
const twoFrames = (page: Page) =>
	page.evaluate(
		() =>
			new Promise((done) => {
				const frame = (window as unknown as { drawn: typeof requestAnimationFrame }).drawn;
				frame(() => frame(done));
			}),
	);

/** The page never scrolled away from 600 px, and is there now. */
async function stayed(page: Page, what: string) {
	expect(
		(await seen(page)).scrolls.filter((y) => y !== 600),
		`${what}: the page never scrolled away`,
	).toEqual([]);
	expect(await page.evaluate(() => scrollY), `${what}: the page where it was`).toBe(600);
}

// A wheel and a key exist where there is a mouse and a keyboard: the three desktop viewports.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.sheets.page-behind.wheel-and-keys at ${vp}: with the page at 600 px and a sheet open, the page behind does not move when the sheet opens, nor under a wheel over the backdrop or the End key`, async ({
		server,
		open,
	}) => {
		await importCards(server, await zendikar());
		const page = await open(server, vp);
		// The browser's frames, kept before the page's timers and frames become the clock's.
		await page.evaluate(() => Object.assign(window, { drawn: requestAnimationFrame.bind(window) }));
		await page.clock.install();

		for (const [name, openSheet] of Object.entries(SHEETS)) {
			await page.evaluate(() => window.scrollTo(0, 600));
			const before = await behind(page);
			const sheet = await openSheet(page);
			expect(await behind(page), `${name}: the page and its layout where they were`).toEqual(before);
			await record(page);

			// Over the backdrop, left of the modal.
			await page.mouse.move(20, 300);
			await page.mouse.wheel(0, 700);
			await expect.poll(async () => (await seen(page)).wheels, `${name}: the wheel reached the page`).toBe(1);
			await twoFrames(page);
			await runClockOut(page);
			await stayed(page, `${name}, the wheel`);

			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
		}

		// A key scrolls the page only from outside the sheet's controls: with the scan review open, whatever
		// holds the focus is left first (where the focus goes is not stated), so End goes to the page.
		await page.evaluate(() => window.scrollTo(0, 600));
		const scanner = await SHEETS.scanner!(page);
		await choosePhotos(scanner, 'single-m11-146.jpg');
		await reviewLast(scanner);
		await expect(scanner.getByRole('heading', { name: 'Match found' })).toBeVisible();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await record(page);

		await page.keyboard.press('End');
		await expect.poll(async () => (await seen(page)).keys, 'the key reached the page').toBe(1);
		await twoFrames(page);
		await runClockOut(page);
		await stayed(page, 'the scan review, End');
	});
}
