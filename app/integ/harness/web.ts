/**
 * Layer 2b: the interface in the installed Chromium, driven by Playwright, against the real server.
 * Tests import `test` and `expect` from here. When a test ends, every page it opened that is still
 * open on a running server has its grid compared with `/api/library`, then each server it started
 * has its database compared with its photo folder (server.ts) and is stopped.
 */
import fs from 'node:fs';
import {
	type Browser,
	type BrowserContext,
	test as base,
	expect,
	type Locator,
	type Page,
} from '@playwright/test';
import type { CardEntry, IdentifyResponse } from '../../shared/api.ts';
import { LAUNCH, titleViewport, VIEWPORT_NAMES, type Viewport, WAIT_MS } from './config.ts';
import {
	type Launch,
	launchServer,
	library,
	photo,
	type Server,
	type ServerOptions,
	startServer,
	type TestEnd,
} from './server.ts';

export { expect };

/** The viewports of Phase 6, Configuration: touch at the phone and the tablet, a mouse at the rest. */
export const VIEWPORTS = {
	/** iPhone 16 Pro Max, Chrome DevTools' preset. */
	phone: { viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
	/** iPad Pro 13, Chrome DevTools' preset. */
	tablet: { viewport: { width: 1032, height: 1376 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
	'1080p': {
		viewport: { width: 1920, height: 1080 },
		deviceScaleFactor: 1,
		isMobile: false,
		hasTouch: false,
	},
	'2k': { viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
	'4k': { viewport: { width: 3840, height: 2160 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
} as const satisfies Record<Viewport, unknown>;
export type { Viewport };
/**
 * A route's test runs at every viewport at which its action exists, one test per viewport, named
 * `<route id> at <viewport>: ...` (README.md, "At which viewports"). These are the usual sets.
 */
export const ALL_VIEWPORTS: Viewport[] = [...VIEWPORT_NAMES];
/** Where touch exists: a swipe, a tap that only a finger makes. */
export const TOUCH_VIEWPORTS = ALL_VIEWPORTS.filter((vp) => VIEWPORTS[vp].hasTouch);
/** Where a mouse and a keyboard are used: a hover, a key, a drag and drop. */
export const MOUSE_VIEWPORTS = ALL_VIEWPORTS.filter((vp) => !VIEWPORTS[vp].hasTouch);

export interface OpenOptions {
	/** The OS setting the page sees (`prefers-color-scheme`); default dark. */
	colorScheme?: 'light' | 'dark';
	/** The address to open; default `/`. */
	path?: string;
	/**
	 * `lan` (default): the machine's LAN address, an insecure context, as on the phone. `local`:
	 * 127.0.0.1, a secure context; only where the service worker is the subject.
	 */
	origin?: 'lan' | 'local';
	/**
	 * `served` (default): card art is answered with a generated photo. `blocked`: left to the host
	 * rule at launch, for a test of what a reload fetches again (routing turns the HTTP cache off).
	 */
	art?: 'served' | 'blocked';
	/** localStorage entries set before the app's own scripts run. */
	storage?: Record<string, string>;
}

/**
 * Press: a tap at a touch viewport, a click at the others. It takes a Locator from a page that
 * `open` made, since the page's viewport decides.
 */
export async function press(target: Locator): Promise<void> {
	if (VIEWPORTS[viewportOf(target.page())].hasTouch) await target.tap();
	else await target.click();
}

const viewports = new WeakMap<Page, Viewport>();

export function viewportOf(page: Page): Viewport {
	const vp = viewports.get(page);
	if (!vp) throw new Error('integ: this page was not opened by `open`');
	return vp;
}

/**
 * A real swipe: raw touch events through the DevTools session (Phase 6, Experiment 1), from the
 * centre of `start`, `dy` px down (negative: up) in `moves` equal moves `everyMs` apart. While the
 * page's clock is not installed, the page sees the events' own time stamps, so the gesture's speed is
 * exactly what is asked for (with the clock installed, see README.md, "Where the expectation is that
 * something does not happen").
 */
export async function swipe(
	start: Locator,
	gesture: { dy: number; dx?: number; moves: number; everyMs: number },
): Promise<void> {
	const page = start.page();
	const box = await start.boundingBox();
	if (!box) throw new Error('integ: the swipe starts on something not on screen');
	const cdp = await page.context().newCDPSession(page);
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	const t0 = Date.now() / 1000;
	const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', i: number) =>
		cdp.send('Input.dispatchTouchEvent', {
			type,
			timestamp: t0 + (i * gesture.everyMs) / 1000,
			touchPoints:
				type === 'touchEnd'
					? []
					: [{ x: x + ((gesture.dx ?? 0) * i) / gesture.moves, y: y + (gesture.dy * i) / gesture.moves }],
		});
	await touch('touchStart', 0);
	for (let i = 1; i <= gesture.moves; i++) await touch('touchMove', i);
	await touch('touchEnd', gesture.moves);
	await cdp.detach();
}

/**
 * Lets what an action set going run out, for a look at something that must not have happened
 * (README.md, "Where the expectation is that something does not happen"). Install the page's clock
 * (`page.clock.install()`) before the action and call this after it, before the look; a test calls
 * it and does not copy it. It takes turns within the bound (`expect.poll`): a turn counts the
 * entries of `document.getAnimations()` that are running and whose end is not `Infinity`, runs the
 * clock on by the bound (`page.clock.runFor(WAIT_MS)`), and counts again; the turn that counts none
 * at its start and none at its end is the last. So it waits for the timers and frames the clock runs
 * that are due within the bound from a turn's start, and for those animations, and for nothing else.
 * A page whose clock was not installed before the call is refused before the first turn.
 */
export async function runClockOut(page: Page): Promise<void> {
	// Playwright installs a context's clock on the first call of any of its methods, `runFor` among them,
	// and an installed clock is `globalThis.__pwClock` in the page (`Clock._installIfNeeded`,
	// playwright-core's server/clock.ts). Without the test's own install, the first turn would install it
	// after the action, whose timers would stay on the real clock, waited for by nothing.
	if (!(await page.evaluate(() => '__pwClock' in globalThis))) {
		throw new Error(
			'runClockOut: the page clock was not installed before the action; call `await page.clock.install()` before the action, then runClockOut(page) after it',
		);
	}
	const running = () =>
		page.evaluate(
			() =>
				document
					.getAnimations()
					.filter(
						(a) =>
							a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY,
					).length,
		);
	await expect
		.poll(
			async () => {
				const before = await running();
				await page.clock.runFor(WAIT_MS);
				return before + (await running());
			},
			{ message: 'a turn of the page clock with no transition or animation with an end running' },
		)
		.toBe(0);
}

/**
 * Whether a person can see `target` now. Playwright's `toBeVisible()` counts an element at opacity 0 as
 * visible; this reads the browser's own `checkVisibility`, which also counts opacity and visibility, its
 * ancestors' included (README.md, "Where the expectation is that something does not happen").
 */
export function canBeSeen(target: Locator): Promise<boolean> {
	return target.evaluate((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
}

/** The scanner, opened by its button, at its first view (taking photos). */
export async function openScanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(scanner.getByRole('heading', { level: 2, name: 'Scan', exact: true })).toBeVisible();
	return scanner;
}

/** Photos chosen in the open scanner with "Choose photos", in one pick, as a person's picker gives them. */
export function choosePhotos(scanner: Locator, ...files: string[]): Promise<void> {
	return scanner.locator('input[type=file][multiple]').setInputFiles(files.map((file) => photo(file)));
}

/**
 * At the scanner's first view: waits until `count` of its photos have been worked on, as its count line
 * says ("5 photos, 2 being identified"), one photo at a time. The scans are worked on one after another, so
 * each step is one photo's work, a wait of its own within the bound (README.md, "No limit typed in").
 */
export async function scansDone(scanner: Locator, count: number): Promise<void> {
	const line = scanner.getByText(/^\d+ photos?(, \d+ being identified)?$/);
	const done = async () => {
		const said = /^(\d+) photos?(?:, (\d+) being identified)?$/.exec((await line.allTextContents())[0] ?? '');
		return said ? Number(said[1]) - Number(said[2] ?? 0) : 0;
	};
	for (let n = 1; n <= count; n++)
		await expect.poll(done, `${n} of ${count} worked on`).toBeGreaterThanOrEqual(n);
}

/** From the scanner's first view: "Review N", then the last scan's row opened once its result is in. */
export async function reviewLast(scanner: Locator): Promise<Locator> {
	await press(scanner.getByRole('button', { name: /^Review \d+$/ }));
	const row = scanner.getByRole('listitem').last();
	await expect(row.getByRole('status'), 'its result in').toHaveCount(0);
	await press(row.getByRole('button'));
	return scanner;
}

/**
 * A photo, then its review: the scanner opened by its button, its Foil switch pressed first when asked,
 * the photo chosen, "Review N", and its row opened once it is identified. Resolves with the scanner.
 */
export async function scanToReview(
	page: Page,
	file: string,
	options: { foil?: boolean } = {},
): Promise<Locator> {
	const scanner = await openScanner(page);
	if (options.foil) {
		// At the first view the scanner's own Foil switch is the one control that is pressed or not.
		const foil = scanner.locator('button[aria-pressed]');
		await press(foil);
		await expect(foil).toHaveAttribute('aria-pressed', 'true');
	}
	await choosePhotos(scanner, file);
	return reviewLast(scanner);
}

/**
 * The identify requests of a page, as they come, numbered from 1: each sent on to the server once let go
 * (those in `hold` wait for `release(n)`), its real answer passed through `change` on the way back (a
 * confidence set, as the server would give it for another photo), or refused as a network failure when
 * in `fail`. `sent` holds each request's photo, in order.
 */
export async function identifyRequests(
	page: Page,
	options: {
		hold?: number[];
		fail?: number[];
		change?: (answer: IdentifyResponse, n: number) => IdentifyResponse;
	} = {},
) {
	const sent: Buffer[] = [];
	const gates = new Map<number, () => void>();
	const held = new Map<number, Promise<void>>();
	for (const n of options.hold ?? []) held.set(n, new Promise((go) => gates.set(n, go)));
	await page.route('**/api/identify', async (route) => {
		const n = sent.push(route.request().postDataBuffer()!);
		await held.get(n);
		if (options.fail?.includes(n)) return route.abort('connectionrefused');
		const response = await route.fetch();
		const answer = (await response.json()) as IdentifyResponse;
		await route.fulfill({ response, json: options.change ? options.change(answer, n) : answer });
	});
	return { sent, release: (n: number) => gates.get(n)!() };
}

/** What the library screen has finished loading: no spinner in the main area. */
export async function ready(page: Page): Promise<void> {
	await expect(page.getByRole('heading', { level: 1, name: 'MTG Scanner' })).toBeVisible();
	await expect(page.locator('main [role="status"]')).toHaveCount(0);
}

/** A tile as the grid shows it, and as a card of `/api/library` should look there. */
const tileOf = (c: CardEntry) =>
	`${c.name} | ${`${c.set_code?.toUpperCase() ?? ''} ${c.collector_number ?? ''}`.trim()} | x${c.count}${c.foil ? ' | foil' : ''}`;

async function gridDifferences(page: Page, server: Server): Promise<string[]> {
	const shown = await page.locator('main .grid > button').evaluateAll((tiles) =>
		tiles.map((tile) => {
			const [name, label] = [...tile.querySelectorAll('p')].map((p) =>
				(p.textContent ?? '').replace(/\s+/g, ' ').trim(),
			);
			const badges = [...tile.querySelectorAll('span')].map((s) => (s.textContent ?? '').trim());
			const count = badges.find((b) => b.startsWith('×'))?.slice(1) ?? '1';
			return `${name} | ${label} | x${count}${badges.includes('Foil') ? ' | foil' : ''}`;
		}),
	);
	const held = (await library(server)).map(tileOf);
	// No search and no filter in the address: the grid is the whole library; newest first, as the
	// library lists it, unless a sort is given too.
	const address = new URL(page.url()).searchParams;
	if ([...address.keys()].every((key) => key === 'sort')) {
		const [a, b] = address.has('sort') ? [[...shown].sort(), [...held].sort()] : [shown, held];
		return JSON.stringify(a) === JSON.stringify(b)
			? []
			: [`grid [${shown.join('; ')}]`, `library [${held.join('; ')}]`];
	}
	const left = [...held];
	const extra = shown.filter((tile) => {
		const i = left.indexOf(tile);
		if (i < 0) return true;
		left.splice(i, 1);
		return false;
	});
	return extra.map((tile) => `the grid shows ${tile}, which /api/library does not hold`);
}

/**
 * The grid against `/api/library` (Phase 6, Components, section 2): with no search and no filter in
 * the address, the same cards (in the same order when there is no sort either); with a search or a
 * filter, only cards the library holds. Waits for the two to agree.
 */
export async function assertGridMatchesLibrary(page: Page, server: Server): Promise<void> {
	await expect
		.poll(() => gridDifferences(page, server), { message: 'the grid against /api/library' })
		.toEqual([]);
}

/** The pages and servers of one test, and the checks at its end. */
class Route implements TestEnd {
	readonly #ends: (() => Promise<void>)[] = [];
	readonly #pages = new Map<Page, Server>();
	readonly #contexts: BrowserContext[] = [];

	after(fn: () => Promise<void>): void {
		this.#ends.push(fn);
	}

	async open(browser: Browser, server: Server, vp: Viewport, options: OpenOptions = {}): Promise<Page> {
		const context = await browser.newContext({
			...VIEWPORTS[vp],
			colorScheme: options.colorScheme ?? 'dark',
			reducedMotion: 'reduce',
		});
		this.#contexts.push(context);
		if (options.storage) {
			await context.addInitScript((entries) => {
				for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
			}, options.storage);
		}
		if ((options.art ?? 'served') === 'served') {
			const art = fs.readFileSync(photo('empty.jpg'));
			await context.route('https://cards.scryfall.io/**', (r) =>
				r.fulfill({ status: 200, contentType: 'image/jpeg', body: art }),
			);
		}
		const page = await context.newPage();
		viewports.set(page, vp);
		this.#pages.set(page, server);
		await page.goto((options.origin === 'local' ? server.url : server.lanUrl) + (options.path ?? '/'));
		await ready(page);
		return page;
	}

	async end(): Promise<void> {
		const problems: string[] = [];
		for (const [page, server] of this.#pages) {
			if (page.isClosed() || !server.running) continue;
			await assertGridMatchesLibrary(page, server).catch((err: Error) => problems.push(err.message));
		}
		await Promise.all(this.#contexts.map((c) => c.close()));
		for (const fn of this.#ends) await fn().catch((err: Error) => problems.push(err.message));
		if (problems.length > 0) throw new Error(problems.join('\n'));
	}
}

export interface Fixtures {
	/** A real server with an empty library, started for this test. */
	server: Server;
	/** Start another server, or start one again on a data directory (`options.dataDir`). */
	startServer: (options?: ServerOptions) => Promise<Server>;
	/** Start a server that may refuse to start. */
	launchServer: (options?: ServerOptions) => Promise<Launch>;
	/** The app of `server` at a viewport, in a new browser context, once the library has loaded. */
	open: (server: Server, viewport: Viewport, options?: OpenOptions) => Promise<Page>;
}

export const test = base.extend<Fixtures & { route: Route }>({
	// biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this pattern
	route: async ({}, use) => {
		const route = new Route();
		await use(route);
		await route.end();
	},
	startServer: async ({ route }, use) => use((options) => startServer(route, options)),
	launchServer: async ({ route }, use) => use((options) => launchServer(route, options)),
	server: async ({ startServer }, use) => use(await startServer()),
	open: async ({ browser, route }, use, testInfo) => {
		let first = true;
		await use((server, vp, options) => {
			// The test of `<route id> at <viewport>:` opens its first page at that viewport.
			const named = titleViewport(testInfo.title);
			if (first && named && named !== vp) {
				throw new Error(`integ: "${testInfo.title}" opens its first page at ${vp}, not ${named}`);
			}
			first = false;
			return route.open(browser, server, vp, options);
		});
	},
});

/**
 * For a test of the address under fast typing: `test.use(withAddressLimit)` launches Chromium
 * without Playwright's `--disable-ipc-flooding-protection`, so the browser's limit on address
 * rewrites applies as in a person's browser (Phase 6, Browser harness).
 */
export const withAddressLimit = {
	launchOptions: { ...LAUNCH, ignoreDefaultArgs: ['--disable-ipc-flooding-protection'] },
};
