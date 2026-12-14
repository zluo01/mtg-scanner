/**
 * The interface's items (README.md, "What is measured"): the behaviours of the interface that category 3's
 * scan settled (docs/phase6-validator.md, its run record and decisions 32 to 37), each at the ends of the
 * variables that move its time, every one over the library of 3,500 cards and at full speed (the owner's
 * rulings of 2026-12-06: no smaller library, no slowed processor). Each is measured the way the browser
 * measures itself (measures.ts, Phase 6, decision 37): the opening by its Largest Contentful Paint, an
 * interaction drawn in the next frame by its Event Timing duration, a flow that waits for the server or the
 * detector by the User Timing measure between the app's own marks. An item is one behaviour at one
 * setting; each of its runs leaves the library as it found it (but for its order after scan-add of a card
 * held), so that its runs are alike.
 */
import type { Locator, Page } from '@playwright/test';
import ttest from 'ttest';
import type { Server } from '../harness/server.ts';
import { clearMarks, flow, interaction, measured, onScreen, opening, settled, taps } from './measures.ts';
import {
	addScan,
	dataDir,
	type Item,
	LIBRARY,
	MEGAPIXELS,
	type Measured,
	NOTHING,
	put,
	remove,
	type Session,
} from './session.ts';

/** How many times each item is run: the owner's choice (2026-12-06). The one place it is set. */
const RUNS = 50;

const [PHONE_MP, LARGE_MP] = MEGAPIXELS;
/** What a person types into the library's search: a word of a card name. */
const SEARCH = 'titan';
/** The card search: a name found at once (and NOTHING, a text no name holds). */
const NAME = 'inferno titan';

/**
 * The app's User Timing marks (README.md, "The marks"): the one where the person's action is taken, the
 * one set once the frame that shows its result has been painted. `library:shown` is set so after any
 * change of the library's list.
 */
const SHOWN = 'library:shown';
const MARKS = {
	return: ['return-reload:taken', SHOWN],
	change: ['card-change:pressed', 'card-change:shown'],
	remove: ['card-delete:pressed', SHOWN],
	search: ['card-search:typed', 'card-search:shown'],
	scan: ['scan:chosen', 'scan:shown'],
	add: ['scan-add:pressed', SHOWN],
	addAll: ['scan-add-all:pressed', 'scan-add-all:shown'],
	import: ['import:chosen', SHOWN],
} as const;

/**
 * How an item is measured: by which of the three, the steps around its runs, and one run. What `prepare`
 * gives is the page (or pages) the item keeps through its runs, with what else its runs need; none where
 * every run opens a page of its own.
 */
interface Steps<C extends Kept> {
	by: 'LCP' | 'Event Timing' | 'User Timing';
	marks?: readonly string[];
	/**
	 * The runs before the timed ones, untimed (README.md, "How many runs"): a page's first time of an action
	 * is another state. One by default; two where the runs go one way and the next back (`round`), one each
	 * way; none where every run is the first of its kind, which is what the item measures (a new page each
	 * run).
	 */
	untimed?: 0 | 2;
	prepare(s: Session): Promise<C>;
	/** One run: its time in ms. `round` counts the runs, for an action and its undoing in turn. */
	run(s: Session, ctx: C, round: number): Promise<number>;
	/** After `rounds` runs, the untimed ones (none, one or two) counted. */
	close?(s: Session, ctx: C, rounds: number): Promise<void>;
}

/** The page of an item that keeps one page through its runs. */
interface Paged {
	page: Page;
}
/** What an item keeps through its runs: one page, two (two devices), or none. */
type Kept = Paged | Paged[] | null;
const pagesOf = (ctx: Kept): Page[] =>
	ctx === null ? [] : Array.isArray(ctx) ? ctx.map((c) => c.page) : [ctx.page];

/** Nearest-rank percentile of the runs (as the server's start is read in run.ts). */
const at = (sorted: number[], p: number) => sorted[Math.ceil((p / 100) * sorted.length) - 1]!;

/** The figures of an item's timed runs. */
function percentiles(times: number[]): Measured['figures'] {
	const sorted = [...times].sort((a, b) => a - b);
	const [p50, p90, p97_5, p99] = [50, 90, 97.5, 99].map((p) => at(sorted, p));
	return { p50, p90, p97_5, p99 };
}

/**
 * An item of the interface: once its pages have settled from their opening (`settled`), its untimed runs
 * (`Steps.untimed`), then RUNS runs; the figures are their percentiles, the result every timed run.
 */
const item = <C extends Kept>(behaviour: string, setting: string, steps: Steps<C>): Item => ({
	name: `${behaviour} | ${setting}`,
	measure: async (s): Promise<Measured> => {
		const ctx = await steps.prepare(s);
		for (const p of pagesOf(ctx)) await settled(p);
		const untimed = steps.untimed ?? 1;
		const times: number[] = [];
		let round = 0;
		try {
			for (; round < untimed + RUNS; round++) {
				const ms = await steps.run(s, ctx, round);
				if (round >= untimed) times.push(ms);
			}
		} finally {
			await steps.close?.(s, ctx, round);
		}
		return { figures: percentiles(times), result: { by: steps.by, marks: steps.marks, times } };
	},
});

const close = async (_s: Session, ctx: unknown) => (ctx as Paged).page.context().close();
const page = async (s: Session) => ({ page: (await s.open(s.server)).page });
const sheet = (p: Page, name: string) => p.getByRole('dialog', { name });
const firstTile = (p: Page) => p.locator('main .grid > button').first();
/** The window focused again: the app's return listener (lib/library.ts). */
const focus = (p: Page) => () => p.evaluate(() => dispatchEvent(new Event('focus')));
/** The Event Timing duration of a tap (it ends with its click), and of a key (with its keyup). */
const tapped = (p: Page, target: Locator) => interaction(p, 'click', () => target.tap());
const keyed = (p: Page, key: string) => interaction(p, 'keyup', () => p.keyboard.press(key));

/** Bring the page's library up to date the way a return to the app does, and wait for `count` cards. */
async function refresh(p: Page, count: number) {
	await focus(p)();
	await onScreen(p, count);
}

/** A sheet opened by `opener`, waited for. */
async function opened(p: Page, opener: Locator, name: string) {
	await opener.tap();
	await sheet(p, name).waitFor();
}

/** A page with the scanner open. */
async function scanner(s: Session): Promise<Paged> {
	const ctx = await page(s);
	await opened(ctx.page, ctx.page.getByRole('button', { name: 'Scan a card' }), 'Scan cards');
	return ctx;
}

const openSettings = (p: Page) => opened(p, p.getByRole('button', { name: 'Settings' }), 'Settings');

/** A page with Settings open. */
async function settings(s: Session): Promise<Paged> {
	const ctx = await page(s);
	await openSettings(ctx.page);
	return ctx;
}

/** A page with Filters open. */
async function filters(s: Session): Promise<Paged> {
	const ctx = await page(s);
	await opened(ctx.page, ctx.page.getByRole('button', { name: /^Filters/ }), 'Filters');
	return ctx;
}

/** A Moxfield file chosen in Settings, as a person's picker gives it. */
const chooseCsv = (p: Page, csv: string) =>
	sheet(p, 'Settings')
		.locator('input[type=file]')
		.setInputFiles({ name: 'moxfield.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });

/** Photos chosen in the open scanner with "Choose photos", as a person's picker gives them. */
const choosePhoto = (p: Page, ...photos: string[]) =>
	sheet(p, 'Scan cards').locator('input[type=file][multiple]').setInputFiles(photos);

/** The scanner's list, once every scan in it has its result. */
async function list(p: Page) {
	const dialog = sheet(p, 'Scan cards');
	await dialog.getByRole('button', { name: /^Review \d+$/ }).tap();
	await dialog.getByRole('listitem').getByRole('status').first().waitFor({ state: 'detached' });
}

/** Back to the scanner's first view, every scan discarded ("Discard all", confirmed). */
async function discard(p: Page) {
	const dialog = sheet(p, 'Scan cards');
	await list(p);
	await dialog.getByRole('button', { name: 'Discard all' }).tap();
	await dialog.getByRole('button', { name: 'Discard all' }).tap();
	await dialog.getByRole('button', { name: 'Choose photos' }).waitFor();
}

/** Photos chosen at once while the foil switch is pressed, and chosen again once their cards are cut out. */
const BATCH = 10;

/**
 * The scanner's foil switch pressed again and again (`taps`: sent without waiting for the page, each timed by
 * Event Timing), on a page at rest, or while phone photos are worked on, ten chosen at once and ten more as
 * soon as the last of them is cut out (its identify request sent), so that a photo is always being prepared.
 * One photo is scanned first, untimed: the detector is loaded and the sheet as tall as a batch makes it. Of
 * the 1 + RUNS taps, the first is untimed.
 */
const foilPresses = (setting: string, working: boolean): Item => ({
	name: `scanner-press | ${setting}`,
	measure: async (s) => {
		const { page: p } = await scanner(s);
		try {
			await flow(p, MARKS.scan, () => choosePhoto(p, s.files.phone));
			await settled(p);
			const box = (await sheet(p, 'Scan cards').locator('button[aria-pressed]').boundingBox())!;
			let chosen = 0;
			let cut = 0;
			p.on('request', (r) => {
				if (r.url().endsWith('/api/identify')) cut++;
			});
			const more = async () => {
				if (!working || cut < chosen) return;
				await choosePhoto(p, ...Array<string>(BATCH).fill(s.files.phone));
				chosen += BATCH;
			};
			const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			const times = (await taps(p, point, 1 + RUNS, more)).slice(1);
			return { figures: percentiles(times), result: { by: 'Event Timing', times } };
		} finally {
			await p.context().close();
		}
	},
});

const later = (setting: string, photo: (s: Session) => string) =>
	item<Paged>('scan', setting, {
		by: 'User Timing',
		marks: MARKS.scan,
		prepare: scanner,
		run: async (s, { page: p }) => {
			const ms = await flow(p, MARKS.scan, () => choosePhoto(p, photo(s)));
			await discard(p);
			return ms;
		},
		close,
	});

export const WEB_ITEMS: Item[] = [
	// The opening: its Largest Contentful Paint.
	item('open-app', 'a new page at the address', {
		by: 'LCP',
		untimed: 0,
		prepare: async () => null,
		run: async (s) => {
			const { page: p } = await s.open(s.server);
			const ms = await opening(p);
			await p.context().close();
			return ms;
		},
	}),

	// Interactions drawn in the next frame: their Event Timing durations.
	...[
		{ setting: 'the first key of a word typed (t)', clears: false },
		{ setting: 'the field cleared by its clear button', clears: true },
	].map(({ setting, clears }) =>
		item<Paged>('library-search', setting, {
			by: 'Event Timing',
			prepare: async (s) => {
				const ctx = await page(s);
				await ctx.page.getByRole('button', { name: 'Search', exact: true }).tap();
				return ctx;
			},
			// The empty field focused (the clear button took the focus), its first key, the rest of the word
			// filled in, then the field cleared: both the narrowing key and the clearing tap every run.
			run: async (_s, { page: p }) => {
				const box = p.getByRole('searchbox');
				await box.tap();
				const key = await keyed(p, SEARCH[0]!);
				await box.fill(SEARCH);
				const cleared = await tapped(p, p.getByRole('button', { name: 'Clear search' }));
				return clears ? cleared : key;
			},
			close,
		}),
	),
	item<Paged>('library-sort', 'by name and back by date in turn', {
		by: 'Event Timing',
		untimed: 2,
		prepare: page,
		// Each run the other order: both put every tile in its new place. The tap sorts and closes the sheet.
		run: async (_s, { page: p }, round) => {
			await opened(p, p.getByRole('button', { name: /^Sort:/ }), 'Sort cards');
			const label = round % 2 === 0 ? 'Name' : 'Recently added';
			const ms = await tapped(p, sheet(p, 'Sort cards').getByRole('button', { name: label, exact: true }));
			await sheet(p, 'Sort cards').waitFor({ state: 'hidden' });
			return ms;
		},
		close,
	}),
	...[
		{ setting: 'Rare ticked', widens: false },
		{ setting: 'Rare unticked', widens: true },
	].map(({ setting, widens }) =>
		item<Paged>('library-filter', setting, {
			by: 'Event Timing',
			prepare: filters,
			run: async (_s, { page: p }) => {
				const rare = sheet(p, 'Filters').getByRole('button', { name: 'Rare', exact: true });
				const narrowed = await tapped(p, rare);
				const widened = await tapped(p, rare);
				return widens ? widened : narrowed;
			},
			close,
		}),
	),
	...[
		{ setting: "the first letter of a held set's name typed", clears: false },
		{ setting: 'the key that clears it', clears: true },
	].map(({ setting, clears }) =>
		item<Paged & { letter: string }>('filter-find', setting, {
			by: 'Event Timing',
			prepare: async (s) => {
				const ctx = await filters(s);
				// The first letter of the newest card's set name: a set the library holds.
				const letter = (await s.cards(s.server))[0]!.set_name![0]!.toLowerCase();
				return { ...ctx, letter };
			},
			run: async (_s, { page: p, letter }) => {
				await sheet(p, 'Filters').getByPlaceholder('Find a set').tap();
				const narrowed = await keyed(p, letter);
				const cleared = await keyed(p, 'Backspace');
				return clears ? cleared : narrowed;
			},
			close,
		}),
	),
	...['Sort cards', 'Filters'].map((name) =>
		item<Paged>('sheet-open-close', `${name} opened`, {
			by: 'Event Timing',
			prepare: page,
			run: async (_s, { page: p }) => {
				const opener = p.getByRole('button', { name: name === 'Filters' ? /^Filters/ : /^Sort:/ });
				const ms = await tapped(p, opener);
				await sheet(p, name).getByRole('button', { name: 'Close' }).tap();
				await sheet(p, name).waitFor({ state: 'hidden' });
				return ms;
			},
			close,
		}),
	),
	item<Paged>('sheet-open-close', 'Sort cards closed', {
		by: 'Event Timing',
		prepare: page,
		run: async (_s, { page: p }) => {
			await opened(p, p.getByRole('button', { name: /^Sort:/ }), 'Sort cards');
			const ms = await tapped(p, sheet(p, 'Sort cards').getByRole('button', { name: 'Close' }));
			await sheet(p, 'Sort cards').waitFor({ state: 'hidden' });
			return ms;
		},
		close,
	}),
	item<Paged>('sheet-open-close', 'a control pressed in Settings', {
		by: 'Event Timing',
		untimed: 2,
		prepare: settings,
		// The import's mode, the other one each run: a control that only changes itself.
		run: async (_s, { page: p }, round) => {
			const label = round % 2 === 0 ? 'Add its copies' : "Use the file's count";
			return tapped(p, sheet(p, 'Settings').getByRole('button', { name: label, exact: true }));
		},
		close,
	}),
	...[
		{ setting: 'every card with a photo, on and off in turn', photos: true },
		{ setting: 'no card with a photo, on and off in turn', photos: false },
	].map(({ setting, photos }) =>
		item<Paged & { server: Server }>('photo-toggle', setting, {
			by: 'Event Timing',
			untimed: 2,
			// The library without any scan photo is on a server of its own.
			prepare: async (s) => {
				const server = photos ? s.server : await s.start(await s.library(false));
				return { page: (await s.open(server)).page, server };
			},
			run: (_s, { page: p }) => tapped(p, p.locator('header button[aria-pressed]')),
			close: async (s, { page: p, server }) => {
				await p.context().close();
				if (server !== s.server) await s.discard(server);
			},
		}),
	),
	item<Paged>('theme-change', 'light and dark in turn', {
		by: 'Event Timing',
		untimed: 2,
		prepare: settings,
		run: async (_s, { page: p }, round) => {
			const label = round % 2 === 0 ? 'Light' : 'Dark';
			return tapped(p, sheet(p, 'Settings').getByRole('button', { name: label, exact: true }));
		},
		close,
	}),

	// Flows that wait for the server or the detector: User Timing measures between the app's marks.
	item<Paged & { id: string }>('return-reload', 'another device took a copy up (down the next run)', {
		by: 'User Timing',
		marks: MARKS.return,
		untimed: 2,
		prepare: async (s) => ({ ...(await page(s)), id: (await s.cards(s.server))[0]!.card_id }),
		// Another device changes the first card's count; the page is returned to.
		run: async (s, ctx, round) => {
			await s.send(s.server, `/api/cards/${ctx.id}`, put({ count_change: round % 2 === 0 ? 1 : -1 }));
			return flow(ctx.page, MARKS.return, focus(ctx.page));
		},
		// Back as it was, after an odd number of runs.
		close: async (s, ctx, rounds) => {
			if (rounds % 2 === 1) await s.send(s.server, `/api/cards/${ctx.id}`, put({ count_change: -1 }));
			await close(s, ctx);
		},
	}),
	item<Paged>('card-change', 'one copy more, then one fewer', {
		by: 'User Timing',
		marks: MARKS.change,
		untimed: 2,
		prepare: async (s) => {
			const ctx = await page(s);
			await opened(ctx.page, firstTile(ctx.page), 'Card details');
			return ctx;
		},
		run: (_s, { page: p }, round) => {
			const button = sheet(p, 'Card details').getByRole('button', {
				name: round % 2 === 0 ? 'One more copy' : 'One fewer copy',
			});
			return flow(p, MARKS.change, () => button.tap());
		},
		// Back as it was, after an odd number of runs.
		close: async (s, ctx, rounds) => {
			const first = (await s.cards(s.server))[0]!;
			if (rounds % 2 === 1) await s.send(s.server, `/api/cards/${first.card_id}`, put({ count_change: -1 }));
			await close(s, ctx);
		},
	}),
	item<Paged>('card-delete', 'the newest card, with its photo', {
		by: 'User Timing',
		marks: MARKS.remove,
		prepare: page,
		run: async (s, { page: p }) => {
			const cards = await s.cards(s.server);
			await opened(p, firstTile(p), 'Card details');
			const detail = sheet(p, 'Card details');
			await detail.getByRole('button', { name: 'Delete from library' }).tap();
			const ms = await flow(p, MARKS.remove, () =>
				detail.getByRole('button', { name: 'Delete', exact: true }).tap(),
			);
			// Back as it was: the card added again with a photo, as a scan adds it.
			await addScan(s, cards[0]!.scryfall_id);
			await refresh(p, cards.length);
			return ms;
		},
		close,
	}),
	...[NAME, NOTHING].map((text) =>
		item<Paged>('card-search', `"${text}" typed`, {
			by: 'User Timing',
			marks: MARKS.search,
			prepare: async (s) => {
				const ctx = await page(s);
				await opened(ctx.page, firstTile(ctx.page), 'Card details');
				await sheet(ctx.page, 'Card details').getByRole('button', { name: 'Wrong card?' }).tap();
				return ctx;
			},
			// The app waits 300 ms after the last key before it asks the server: that wait is in the time, as a
			// person waits it.
			run: async (_s, { page: p }) => {
				const box = sheet(p, 'Card details').getByPlaceholder('Card name, or set and number');
				await box.fill('');
				return flow(p, MARKS.search, () => box.fill(text));
			},
			close,
		}),
	),
	later(`a ${PHONE_MP} MP photo`, (s) => s.files.phone),
	later(`a ${LARGE_MP} MP photo`, (s) => s.files.phoneLarge),
	later(`a ${PHONE_MP} MP photo whose first match is weak (two passes)`, (s) => s.files.phoneTurned),
	item('scan', `a ${PHONE_MP} MP photo, the first scan of a page`, {
		by: 'User Timing',
		marks: MARKS.scan,
		untimed: 0,
		prepare: async () => null,
		run: async (s) => {
			const { page: p } = await scanner(s);
			const ms = await flow(p, MARKS.scan, () => choosePhoto(p, s.files.phone));
			await p.context().close();
			return ms;
		},
	}),
	item<Paged[]>('scan', `a ${PHONE_MP} MP photo on each of two devices at once, the slower`, {
		by: 'User Timing',
		marks: MARKS.scan,
		prepare: async (s) => [await scanner(s), await scanner(s)],
		run: async (s, devices) => {
			for (const { page: p } of devices) await clearMarks(p);
			await Promise.all(devices.map(({ page: p }) => choosePhoto(p, s.files.phone)));
			const times = await Promise.all(devices.map(({ page: p }) => measured(p, MARKS.scan)));
			for (const { page: p } of devices) await discard(p);
			return Math.max(...times);
		},
		close: async (_s, devices) => {
			for (const { page: p } of devices) await p.context().close();
		},
	}),
	foilPresses('the foil switch, nothing worked on', false),
	foilPresses(`the foil switch while ${PHONE_MP} MP photos are worked on`, true),
	...[
		{ setting: 'a card not held', held: false },
		{ setting: 'a copy of a card held', held: true },
	].map(({ setting, held }) =>
		item<Paged>('scan-add', setting, {
			by: 'User Timing',
			marks: MARKS.add,
			prepare: scanner,
			run: async (s, { page: p }) => {
				await choosePhoto(p, held ? s.files.phone : s.files.phoneOther);
				const count = (await s.cards(s.server)).length;
				// The scan's review opened from the list once it is identified; Add is pressed once the review shows
				// it; the tile is on the grid when the library is drawn.
				await list(p);
				await sheet(p, 'Scan cards').getByRole('listitem').getByRole('button').tap();
				const add = sheet(p, 'Scan cards').getByRole('button', { name: 'Add', exact: true });
				const ms = await flow(p, MARKS.add, () => add.tap());
				if (!held) {
					await remove(s, s.files.kor.scryfall_id);
					await refresh(p, count);
				} else {
					// A copy of a card held joins it; it is taken off again, and the page brought up to date.
					const titan = (await s.cards(s.server)).find((c) => c.scryfall_id === s.files.titan.scryfall_id)!;
					await s.send(s.server, `/api/cards/${titan.card_id}`, put({ count_change: -1 }));
					await focus(p)();
					await p.waitForFunction(
						(name) => document.querySelector('main .grid > button')?.ariaLabel === name,
						s.files.titan.name,
						{ polling: 'raf' },
					);
				}
				return ms;
			},
			close,
		}),
	),
	item<Paged>('scan-add-all', 'a card not held and a copy of a card held', {
		by: 'User Timing',
		marks: MARKS.addAll,
		prepare: scanner,
		run: async (s, { page: p }) => {
			await choosePhoto(p, s.files.phoneOther, s.files.phone);
			const count = (await s.cards(s.server)).length;
			// "Add 2" is pressed once both are identified; the end mark is set once the last row is gone.
			await list(p);
			const ms = await flow(p, MARKS.addAll, () =>
				sheet(p, 'Scan cards').getByRole('button', { name: 'Add 2' }).tap(),
			);
			// Back as it was: the new card taken off, the copy taken off the card held, the page brought up to date.
			await remove(s, s.files.kor.scryfall_id);
			const titan = (await s.cards(s.server)).find((c) => c.scryfall_id === s.files.titan.scryfall_id)!;
			await s.send(s.server, `/api/cards/${titan.card_id}`, put({ count_change: -1 }));
			await refresh(p, count);
			return ms;
		},
		close,
	}),
	item<Paged>('import', '1 row, a card not held', {
		by: 'User Timing',
		marks: MARKS.import,
		prepare: settings,
		run: async (s, { page: p }) => {
			const count = (await s.cards(s.server)).length;
			const ms = await flow(p, MARKS.import, () => chooseCsv(p, s.files.row));
			await remove(s, s.files.kor.scryfall_id);
			await refresh(p, count);
			return ms;
		},
		close,
	}),
	item('import', `${LIBRARY} rows into an empty library`, {
		by: 'User Timing',
		marks: MARKS.import,
		untimed: 0,
		prepare: async () => null,
		run: async (s) => {
			const fresh = await s.start(dataDir());
			const { page: p } = await s.open(fresh);
			await openSettings(p);
			const ms = await flow(p, MARKS.import, () => chooseCsv(p, s.files.library));
			await p.context().close();
			await s.discard(fresh);
			return ms;
		},
	}),
	item<Paged>('import', `${LIBRARY} rows into the library that holds them`, {
		by: 'User Timing',
		marks: MARKS.import,
		prepare: settings,
		run: (s, { page: p }) => flow(p, MARKS.import, () => chooseCsv(p, s.files.library)),
		close,
	}),
];

/** Every run's time of an interface item, as `item` saves it. */
const timesOf = (m?: Measured) => (m?.result as { times?: number[] } | undefined)?.times;

/**
 * The interface's items, a saved run against a new one (the owner's choice of 2026-12-06): each item's
 * mean then and now, the change in per cent, and the 95% confidence interval of the difference of the
 * means (now - saved) by Welch's t-test, from `ttest` as its README documents it (the two samples of
 * runs, `varEqual: false`, its default alpha of 0.05, `confidence()`, `pValue()`); `slower` when the whole
 * interval is above zero, `faster` when it is below, `equal` otherwise. A table, for the run to print;
 * it never makes the run fail (Phase 6, decision 39).
 */
export function webComparison(saved: Record<string, Measured>, now: Record<string, Measured>): string {
	const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
	const head = [
		'interface item',
		'saved mean ms',
		'now mean ms',
		'change',
		'difference, 95% interval',
		'p',
		'',
	];
	const rows = WEB_ITEMS.map(({ name }) => {
		const [was, is] = [timesOf(saved[name]), timesOf(now[name])];
		if (!was || !is) return [name, '', is ? mean(is).toFixed(1) : '', 'not saved', '', '', ''];
		const [a, b] = [mean(was), mean(is)];
		const change = `${b >= a ? '+' : ''}${((100 * (b - a)) / a).toFixed(1)}%`;
		// Every run of both the same (an interaction always under Event Timing's threshold): Welch's degrees of
		// freedom are 0 / 0, and ttest's interval throws. The difference is then exactly that of the two runs.
		if (new Set(was).size === 1 && new Set(is).size === 1) {
			const word = b > a ? 'slower' : b < a ? 'faster' : 'equal';
			return [name, a.toFixed(1), b.toFixed(1), change, 'none: no run varied', '', word];
		}
		const test = ttest(is, was, { varEqual: false });
		const [lo, hi] = test.confidence();
		const word = lo > 0 ? 'slower' : hi < 0 ? 'faster' : 'equal';
		const interval = `[${lo.toFixed(1)}, ${hi.toFixed(1)}]`;
		return [name, a.toFixed(1), b.toFixed(1), change, interval, test.pValue().toPrecision(2), word];
	});
	const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
	const line = (r: string[]) => r.map((v, i) => v.padEnd(widths[i]!)).join('  ');
	return `${line(head)}\n${rows.map(line).join('\n')}`;
}
