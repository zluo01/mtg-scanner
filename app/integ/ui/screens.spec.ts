/**
 * The screenshot check (README.md): every screen a person sees whose drawing differs from the others', at
 * the phone, the tablet and 1080p in both themes, each compared by Playwright's own visual comparison with
 * the reference saved on this machine for the installed Chromium. A test per screen, on a server of its own
 * holding a small fixed library; card art is the harness's one stand-in picture.
 */
import type { Locator, Page } from '@playwright/test';
import type { Confidence } from '../../shared/api.ts';
import { addCard, importCards, indexOf, printing, type Server } from '../harness/server.ts';
import {
	choosePhotos,
	expect,
	identifyRequests,
	type OpenOptions,
	press,
	scansDone,
	scanToReview,
	test,
	VIEWPORTS,
	type Viewport,
} from '../harness/web.ts';

/** The phone, the tablet and 1080p (Phase 6, Configuration); 2K and 4K draw 1080p's layout. */
const SIZES: Viewport[] = ['phone', 'tablet', '1080p'];
const THEMES = ['dark', 'light'] as const;

/**
 * Magic 2011 1 to 30, added a day apart, counts 1 to 4, every fifth one foil; then Inferno Titan (m11 146)
 * added by a scan, with its photo, so it is the newest card.
 */
async function library(server: Server): Promise<void> {
	const m11 = (await indexOf()).rows
		.filter((p) => p.set_code === 'm11' && p.lang === 'en')
		.sort((a, b) => Number(a.collector_number) - Number(b.collector_number))
		.slice(0, 30);
	const rows = m11.map(
		(p, i) =>
			`${(i % 4) + 1},"${p.name}",m11,${p.collector_number},${i % 5 === 0 ? 'foil' : ''},2026-01-${String(i + 1).padStart(2, '0')} 12:00:00`,
	);
	await importCards(server, `Count,Name,Edition,Collector Number,Foil,Last Modified\n${rows.join('\n')}\n`);
	await addCard(server, (await printing('m11', '146')).scryfall_id);
}

/** Rares and mythics held more than once: six cards, three chips, the count badge at 2. */
const FILTERED = '/?rarity=rare,mythic&copies=multi';

const sheet = (page: Page, name: string) => page.getByRole('dialog', { name });

async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	await expect(sheet(page, 'Scan cards').getByRole('button', { name: 'Choose photos' })).toBeVisible();
	return sheet(page, 'Scan cards');
}

/** A photo, then its review from the list (`scanToReview`); resolves at the heading it leads to. */
async function scan(page: Page, file: string, heading: string): Promise<Locator> {
	const scanning = await scanToReview(page, file);
	await expect(scanning.getByRole('heading', { level: 2 })).toHaveText(heading);
	return scanning;
}

/**
 * Seven photos in one pick, one of each state a scan can be in: Inferno Titan, held, a match; Kor Outfitter
 * a best guess; Azusa not recognised; no card; more than one card; Inferno Titan again, its identify refused
 * by the network; Kor Outfitter again, its identify never answered. Resolves once only that one is left.
 */
async function everyState(page: Page): Promise<Locator> {
	const scanning = await scanner(page);
	await identifyRequests(page, {
		fail: [4],
		hold: [5],
		change: (answer, n) =>
			n === 2 || n === 3
				? { ...answer, confidence: n === 2 ? 'AMBIGUOUS' : 'NO_MATCH', similarity: n === 2 ? 0.55 : 0.3 }
				: answer,
	});
	await choosePhotos(
		scanning,
		'single-m11-146.jpg',
		'single-zen-21.jpg',
		'single-neo-172.jpg',
		'empty.jpg',
		'binder.jpg',
		'single-m11-146.jpg',
		'single-zen-21.jpg',
	);
	await scansDone(scanning, 6);
	await expect(scanning.getByText('7 photos, 1 being identified', { exact: true })).toBeVisible();
	return scanning;
}

/** The server's real answer to the identify, its confidence set on the way to the page (as review-b-*.spec.ts). */
function relabel(page: Page, confidence: Confidence, similarity: number) {
	return page.route('**/api/identify', async (route) => {
		const real = await route.fetch();
		await route.fulfill({ response: real, json: { ...(await real.json()), confidence, similarity } });
	});
}

/** Inferno Titan's detail: the card with a photo. */
async function detail(page: Page): Promise<Locator> {
	await press(page.locator('main').getByRole('button', { name: 'Inferno Titan', exact: true }));
	await expect(sheet(page, 'Card details').getByRole('heading', { level: 3 })).toHaveText('Inferno Titan');
	return sheet(page, 'Card details');
}

/** Settings' import section, with a file chosen; resolves with the server's answer. */
async function importFile(page: Page, text: string) {
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/import');
	await sheet(page, 'Settings')
		.locator('input[type=file]')
		.setInputFiles({ name: 'moxfield.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
	return (await answered).json();
}

interface Screen {
	/** The sizes at which it exists; every size by default. */
	sizes?: Viewport[];
	/** A server with no library. */
	empty?: true;
	/** How the app is opened (`open` in harness/web.ts). */
	opened?: Pick<OpenOptions, 'path' | 'storage'>;
	/** From the library on screen to the screen, as a person gets there; it ends on what the person sees. */
	reach?: (page: Page) => Promise<unknown>;
}

const SCREENS: Record<string, Screen> = {
	'library-empty': { empty: true },
	library: {},
	'library-photos': { opened: { storage: { 'mtg-show-user-images': 'true' } } },
	'library-filtered': { opened: { path: FILTERED } },
	'library-no-matches': { opened: { path: '/?q=zzqqxx&rarity=rare' } },
	'library-search': {
		sizes: ['phone'],
		reach: async (page) => {
			await press(page.getByRole('button', { name: 'Search', exact: true }));
			await page.getByRole('searchbox').fill('angel');
			await expect(page.locator('main .grid > button')).toHaveCount(3);
		},
	},
	sort: {
		reach: async (page) => {
			await press(page.getByRole('button', { name: /^Sort:/ }));
			await expect(sheet(page, 'Sort cards')).toBeVisible();
		},
	},
	filters: {
		opened: { path: FILTERED },
		reach: async (page) => {
			await press(page.getByRole('button', { name: /^Filters/ }));
			await expect(sheet(page, 'Filters').getByRole('button', { name: 'Show 6 cards' })).toBeVisible();
		},
	},
	'filters-lists': {
		opened: { path: FILTERED },
		reach: async (page) => {
			await press(page.getByRole('button', { name: /^Filters/ }));
			await sheet(page, 'Filters').getByRole('heading', { name: 'Artist' }).scrollIntoViewIfNeeded();
		},
	},
	'settings-imported': {
		reach: async (page) => {
			// The notice goes 4 s after it is shown (lib/toast.ts), and a comparison that fails takes its
			// screenshots again for longer: the page's clock is held from before the import, so it stays.
			await page.clock.install();
			await page.clock.pauseAt(await page.evaluate(() => Date.now()));
			await importFile(
				page,
				'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n1,Made Up Card,zzz,999\n',
			);
			await expect(sheet(page, 'Settings').getByText('Read 2 rows')).toBeVisible();
			await expect(sheet(page, 'Settings').getByRole('button', { name: /^Imported 1 row/ })).toBeVisible();
		},
	},
	'settings-refused': {
		reach: async (page) => {
			const { error } = await importFile(page, 'Name,Price\nLightning Bolt,1\n');
			await expect(sheet(page, 'Settings').getByText(error, { exact: true })).toBeVisible();
		},
	},
	scanner: { reach: scanner },
	'scanner-working': {
		reach: async (page) => {
			// The identify is never answered: the scan stays under its spinner in the strip.
			await page.route('**/api/identify', () => {});
			const scanning = await scanner(page);
			await choosePhotos(scanning, 'single-m11-146.jpg');
			await expect(scanning.getByRole('listitem').locator('img')).toBeVisible();
			await expect(scanning.getByText('1 photo, 1 being identified', { exact: true })).toBeVisible();
		},
	},
	'scanner-scans': {
		reach: async (page) => {
			const scanning = await everyState(page);
			// The strip holds every scan and scrolls sideways; the newest is in view.
			await expect(scanning.getByRole('listitem')).toHaveCount(7);
			await expect(scanning.getByRole('listitem').last()).toBeInViewport({ ratio: 1 });
		},
	},
	'scans-list': {
		reach: async (page) => {
			const scanning = await everyState(page);
			await press(scanning.getByRole('button', { name: 'Review 7' }));
			await expect(scanning.getByRole('listitem')).toHaveCount(7);
			await expect(scanning.getByRole('button', { name: 'Add 1' })).toBeVisible();
		},
	},
	'review-match': { reach: (page) => scan(page, 'single-m11-146.jpg', 'Match found') },
	'review-guess': {
		reach: async (page) => {
			await relabel(page, 'AMBIGUOUS', 0.55);
			await scan(page, 'single-zen-21.jpg', 'Best guess');
		},
	},
	'review-none': {
		reach: async (page) => {
			await relabel(page, 'NO_MATCH', 0.3);
			await scan(page, 'single-m11-146.jpg', 'Not recognised');
		},
	},
	'review-printings': {
		reach: async (page) => {
			const review = await scan(page, 'single-m11-146.jpg', 'Match found');
			await press(review.getByRole('button', { name: 'Wrong card' }));
			await expect(review.getByRole('heading', { level: 2 })).toHaveText('Pick the printing');
		},
	},
	'review-find': {
		reach: async (page) => {
			await relabel(page, 'NO_MATCH', 0.3);
			const review = await scan(page, 'single-m11-146.jpg', 'Not recognised');
			await press(review.getByRole('button', { name: 'Search', exact: true }));
			await expect(review.getByRole('heading', { level: 2 })).toHaveText('Find the card');
		},
	},
	detail: { reach: detail },
	'detail-delete': {
		reach: async (page) => {
			const card = await detail(page);
			await press(card.getByRole('button', { name: 'Delete from library' }));
			await expect(card.getByText('Delete this card and its photo?')).toBeVisible();
		},
	},
	'detail-printing': {
		reach: async (page) => {
			const card = await detail(page);
			await press(card.getByRole('button', { name: 'Wrong card?' }));
			await expect(card.getByRole('heading', { level: 2 })).toHaveText('Change printing');
			await expect(card.getByRole('listitem').first()).toBeVisible();
			await expect(card.getByRole('status')).toHaveCount(0);
		},
	},
};

for (const [name, screen] of Object.entries(SCREENS)) {
	test(name, async ({ server, open }) => {
		if (!screen.empty) await library(server);
		for (const size of screen.sizes ?? SIZES) {
			for (const theme of THEMES) {
				const page = await open(server, size, { colorScheme: theme, ...screen.opened });
				await screen.reach?.(page);
				// A screenshot shows a hover effect (Playwright, Visual comparisons): the mouse is moved off what it pressed.
				if (!VIEWPORTS[size].hasTouch) await page.mouse.move(0, 0);
				// The pictures on screen are decoded first: a screenshot taken sooner can lack a tile's art.
				await page.evaluate(() =>
					Promise.all(
						[...document.images]
							.filter((img) => img.getBoundingClientRect().top < innerHeight)
							.map((img) => img.decode()),
					),
				);
				await expect.soft(page).toHaveScreenshot(`${name}-${size}-${theme}.png`);
				await page.context().close();
			}
		}
	});
}
