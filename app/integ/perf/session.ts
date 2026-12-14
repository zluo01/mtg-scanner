/**
 * What the performance check sets up (README.md): the working tree's app, one server on a scratch library
 * of 3,500 cards, the photos, and a browser for the interface. Both layers' lists are of items: each is
 * measured once a run, and what it gives is saved, and shown against what was saved before.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type Browser, chromium, type Page } from '@playwright/test';
import sharp from 'sharp';
import type { CardEntry } from '../../shared/api.ts';
import { data, LAUNCH, RUN, SLOTS, TRAINING } from '../harness/config.ts';
import { prepare } from '../harness/prepare.ts';
import {
	importCards,
	indexOf,
	launchServer,
	type Printing,
	photo,
	printing,
	type Server,
	takeSlot,
} from '../harness/server.ts';
import { VIEWPORTS, type Viewport } from '../harness/web.ts';
import { IN_PAGE, onScreen } from './measures.ts';

/**
 * A library of about twice today's 1,726 cards (Phase 6, decision 32), and phone photos of 12 and 48
 * megapixels.
 */
export const LIBRARY = 3500;
export const MEGAPIXELS = [12, 48] as const;
/** The JPEG quality the page shrinks a photo at (web/src/lib/scan-pipeline.ts, QUALITY), in sharp's scale. */
const SHRUNK_QUALITY = 90;

/** What an item gives: the figures the table shows, and its result, saved whole. */
export interface Measured {
	/** The percentiles in ms and the requests per second, where the item has them. */
	figures: Partial<Record<Figure, number>>;
	result: unknown;
}
export type Figure = 'p50' | 'p90' | 'p97_5' | 'p99' | 'rps';

/** One thing the check measures. */
export interface Item {
	/** "behaviour | setting". */
	name: string;
	measure(s: Session): Promise<Measured>;
}

// --------------------------------------------- requests the items of both layers make

export const JPEG = { 'content-type': 'image/jpeg' };
const JSON_BODY = { 'content-type': 'application/json' };
/** The card search's text that nothing matches (both layers search it). */
export const NOTHING = 'zzqqxx';

export const post = (body: BodyInit, headers: Record<string, string>) => ({ method: 'POST', headers, body });
export const put = (patch: object) => ({ method: 'PUT', headers: JSON_BODY, body: JSON.stringify(patch) });
export const del = { method: 'DELETE' };

/** Delete the library's cards of a printing, through the API. */
export async function remove(s: Session, scryfallId: string) {
	for (const c of await s.cards(s.server)) {
		if (c.scryfall_id === scryfallId) await s.send(s.server, `/api/cards/${c.card_id}`, del);
	}
}

/** A new card of this printing, with a photo, as a scan's Add makes it. */
export const addScan = (s: Session, scryfallId: string) =>
	s.send(
		s.server,
		`/api/cards?card_id=${randomUUID()}&scryfall_id=${scryfallId}&foil=0`,
		post(s.files.reference, JPEG),
	);

/** The load average over 1, 5 and 15 minutes, as `uptime` shows it. */
export const load = (): number[] => os.loadavg().map((l) => Number(l.toFixed(2)));

/** A process's resident memory now, in bytes (`VmRSS`, as harness/measure.ts reads it). */
export function rssOf(pid: number): number {
	return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1]) * 1024;
}

/**
 * The scratch folder of the libraries, emptied when a run starts and removed when it ends: on a real disk,
 * under the user's cache directory, not in the harness's run folder in /tmp, which may be a RAM disk, where
 * SQLite's sync of each write costs nothing (README.md, "What a run does").
 */
const SCRATCH = path.join(
	process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'),
	'mtg-scanner-perf',
);

/** A new data directory in the scratch folder: an empty library, the real index and models linked. */
export function dataDir(): string {
	const dir = fs.mkdtempSync(path.join(SCRATCH, 'data-'));
	fs.symlinkSync(path.join(data(), 'index'), path.join(dir, 'index'));
	fs.symlinkSync(path.join(data(), 'models'), path.join(dir, 'models'));
	return dir;
}

/** A test end that does nothing: the session stops its own servers. */
const NO_END = { after: () => {} };

/** A scene photo enlarged to a phone's `megapixels`, its proportions kept. */
async function phonePhoto(scene: string, megapixels: number, out: string, turned = false): Promise<string> {
	const { width = 0, height = 0 } = await sharp(scene).metadata();
	const scale = Math.sqrt((megapixels * 1e6) / (width * height));
	let image = sharp(scene).resize(Math.round(width * scale), Math.round(height * scale));
	if (turned) image = image.rotate(180);
	await image.jpeg().toFile(out);
	return out;
}

/** A Moxfield file of these printings, one copy each. */
const moxfield = (cards: Printing[]) =>
	`Count,Name,Edition,Collector Number\n${cards
		.map((c) => `1,"${c.name.replaceAll('"', '""')}",${c.set_code},${c.collector_number}`)
		.join('\n')}\n`;

/**
 * The library's printings: the card of the scan photo (a copy of a card held), then the rest drawn evenly
 * from the whole index, each the only row of its id and the only printing with its set and number (so
 * that the file means exactly one printing), English, and none of the printings the scenes show (the other
 * scan photo's card must be found not held).
 */
async function libraryPrintings(size: number, held: Printing, scenes: Printing[]): Promise<Printing[]> {
	const { rows, byId } = await indexOf();
	const numbers = new Map<string, number>();
	const at = (p: Printing) => `${p.set_code} ${p.collector_number.toLowerCase()}`;
	for (const p of rows) numbers.set(at(p), (numbers.get(at(p)) ?? 0) + 1);
	const shown = new Set([held, ...scenes].map(at));
	const eligible = rows.filter(
		(p) =>
			p.lang === 'en' &&
			byId.get(p.scryfall_id)!.length === 1 &&
			numbers.get(at(p)) === 1 &&
			!shown.has(at(p)),
	);
	const step = eligible.length / (size - 1);
	return [held, ...Array.from({ length: size - 1 }, (_, i) => eligible[Math.floor(i * step)]!)];
}

export class Session {
	readonly browser: Browser;
	readonly files: Awaited<ReturnType<typeof makeFiles>>;
	/** The one server, on the library of 3,500 cards. */
	server!: Server;

	constructor(init: Pick<Session, 'browser' | 'files'>) {
		this.browser = init.browser;
		this.files = init.files;
	}

	/** A server of the working tree's app on `dataDir`. */
	async start(dataDir: string): Promise<Server> {
		const launch = await launchServer(NO_END, { dataDir });
		if (!launch.started) throw new Error(`perf: the server did not start:\n${launch.exit.output}`);
		return launch.server;
	}

	/** Stop a server started for one item, and remove its data directory. */
	async discard(server: Server): Promise<void> {
		await server.stop();
		fs.rmSync(server.dataDir, { recursive: true, force: true });
	}

	/**
	 * A library made through the app: the file imported, and with `photos` a scan photo for every card
	 * (hard links of one file), placed before the server that serves it starts.
	 */
	async library(photos: boolean): Promise<string> {
		const dir = dataDir();
		const server = await this.start(dir);
		await importCards(server, this.files.library);
		const cards = await this.cards(server);
		await server.stop();
		if (photos) {
			fs.mkdirSync(path.join(dir, 'scans'), { recursive: true });
			for (const c of cards) fs.linkSync(this.files.cardPhoto, path.join(dir, 'scans', `${c.card_id}.jpg`));
		}
		return dir;
	}

	/** A request and its answer; an answer of HTTP's error classes (400 and up) fails the run. */
	async send(server: Server, pathname: string, init: RequestInit = {}): Promise<{ body: Buffer }> {
		const res = await fetch(server.url + pathname, init);
		const body = Buffer.from(await res.arrayBuffer());
		if (res.status >= 400) {
			throw new Error(`${init.method ?? 'GET'} ${pathname}: ${res.status} ${body.toString().slice(0, 200)}`);
		}
		return { body };
	}

	/** A request whose JSON answer is wanted. */
	async json<T>(server: Server, pathname: string, init: RequestInit = {}): Promise<T> {
		return JSON.parse((await this.send(server, pathname, init)).body.toString());
	}

	cards(server: Server): Promise<CardEntry[]> {
		return this.json<{ cards: CardEntry[] }>(server, '/api/library').then((r) => r.cards);
	}

	/**
	 * A page of the app at the server, as harness/web.ts `open` makes it (a new context at the viewport,
	 * the LAN address, card art answered with a generated photo, reduced motion), the browser's own
	 * measurements read in it (measures.ts), once the library is on screen.
	 */
	async open(server: Server, viewport: Viewport = 'phone'): Promise<{ page: Page }> {
		const context = await this.browser.newContext({
			...VIEWPORTS[viewport],
			colorScheme: 'dark',
			reducedMotion: 'reduce',
		});
		await context.route('https://cards.scryfall.io/**', (r) =>
			r.fulfill({ status: 200, contentType: 'image/jpeg', body: this.files.art }),
		);
		const page = await context.newPage();
		const count = (await this.cards(server)).length;
		await page.addInitScript({ content: IN_PAGE });
		await page.goto(server.lanUrl);
		await onScreen(page, count);
		return { page };
	}

	async close(): Promise<void> {
		await this.server.stop();
		await this.browser.close();
		fs.rmSync(SCRATCH, { recursive: true, force: true });
	}
}

async function makeFiles() {
	const dir = path.join(RUN, 'perf');
	fs.mkdirSync(dir, { recursive: true });
	const titan = await printing('m11', '146');
	const kor = await printing('zen', '21');
	const neo = await printing('neo', '172');
	const scene = photo('single-m11-146.jpg');
	const reference = fs.readFileSync(path.join(TRAINING, '_data/scryfall/images/m11-146.jpg'));
	// Beside the libraries, on the same disk: their photos are hard links of it.
	const cardPhoto = path.join(SCRATCH, 'card.jpg');
	fs.writeFileSync(cardPhoto, reference);
	const [small, large] = MEGAPIXELS;
	const phone = await phonePhoto(scene, small, path.join(dir, `m11-146-${small}mp.jpg`));
	return {
		titan,
		kor,
		/** What the browser sends to be identified: the card cut out, and the same turned over (two passes). */
		reference,
		referenceTurned: await sharp(reference).rotate(180).jpeg().toBuffer(),
		/**
		 * What the browser sends to be found: the 12 MP photo shrunk to 2048 px on its longest side, a JPEG at
		 * the quality the page encodes it at (made here by sharp, not by the browser).
		 */
		shrunk: await sharp(phone)
			.resize(2048, 2048, { fit: 'inside' })
			.jpeg({ quality: SHRUNK_QUALITY })
			.toBuffer(),
		/** The photo every card of the library holds (hard links of one file). */
		cardPhoto,
		/** Card art, as the harness answers it. */
		art: fs.readFileSync(photo('empty.jpg')),
		phone,
		phoneLarge: await phonePhoto(scene, large, path.join(dir, `m11-146-${large}mp.jpg`)),
		phoneTurned: await phonePhoto(scene, small, path.join(dir, `m11-146-${small}mp-turned.jpg`), true),
		phoneOther: await phonePhoto(photo('single-zen-21.jpg'), small, path.join(dir, `zen-21-${small}mp.jpg`)),
		/** One card the library does not hold, as a Moxfield file. */
		row: moxfield([kor]),
		/** The library, as a Moxfield file. */
		library: moxfield(await libraryPrintings(LIBRARY, titan, [kor, neo])),
	};
}

/**
 * Take every place of the harness (nothing else of it runs meanwhile, as harness/measure.ts does), build
 * the app, make the photos and the library, start its server, launch the browser.
 */
export async function openSession(): Promise<Session> {
	for (let n = 0; n < SLOTS; n++) await takeSlot();
	fs.rmSync(SCRATCH, { recursive: true, force: true });
	fs.mkdirSync(SCRATCH, { recursive: true });
	prepare();
	const browser = await chromium.launch({ ...LAUNCH, headless: true });
	try {
		const s = new Session({ browser, files: await makeFiles() });
		s.server = await s.start(await s.library(true));
		return s;
	} catch (err) {
		await browser.close();
		fs.rmSync(SCRATCH, { recursive: true, force: true });
		throw err;
	}
}
