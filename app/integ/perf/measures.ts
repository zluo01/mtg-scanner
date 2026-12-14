/**
 * The interface's times, as the browser itself measures them (README.md, "The interface"; Phase 6,
 * decision 37). Three standard measurements, read from the pages Playwright drives:
 *
 * - the app's opening: its Largest Contentful Paint, through Google's web-vitals (`onLCP`);
 * - an interaction whose result is drawn in the frame after it: its Event Timing duration, from the
 *   input to the next frame painted, the measurement Interaction to Next Paint is built on, read from a
 *   `PerformanceObserver` of `event` entries, an interaction's value being its longest entry, as
 *   web-vitals takes it;
 * - a flow whose result comes later (it waits for the server or the detector): a User Timing measure
 *   between two `performance.mark`s the app sets itself, the one where the person's action is taken and
 *   the one where its result is shown.
 *
 * web-vitals is loaded into each page by the check (one init script: its built file, then `collect`), not
 * bundled into the app.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from '@playwright/test';

type WebVitals = typeof import('web-vitals');

/**
 * The smallest `durationThreshold` an observer of `event` entries may ask for (the specification's; its
 * default is 104): an entry shorter than it is not reported.
 */
const LEAST_THRESHOLD = 16;
/**
 * An interaction the browser counted (`performance.interactionCount` rose) but reported no entry for was
 * shorter than the threshold. The check takes it as 8 ms, a choice of its own: the half of the threshold
 * that the 8 ms rounding allows (web-vitals uses the same figure, but only after a soft navigation or a
 * back/forward-cache restore).
 */
const BELOW_THRESHOLD = 8;

/** What `collect` keeps in the page. */
interface InPage {
	/** The page's Largest Contentful Paint, in ms, once web-vitals reports it final. */
	opening: Promise<number>;
	/** The size (CSS px²) of the largest element painted so far: the LCP candidate web-vitals last reported. */
	candidate: number;
	/** Every `event` entry of an interaction (interactionId not 0), as it is reported. */
	events: { name: string; start: number; duration: number }[];
	/**
	 * The input events of an interaction whose input's wait and handlers together ran past the threshold, so
	 * that their entry will be reported (its duration runs from the input to a paint after the handlers): by
	 * type and time stamp, the entry's name and start.
	 */
	expected: { name: string; start: number }[];
}

/**
 * Runs in the page, after web-vitals' built file in the same script, before the app's own scripts.
 * Playwright runs an init script inside a function of its own, so the file's `var webVitals` is that
 * function's, and is handed over here.
 */
function collect(vitals: WebVitals, threshold: number): void {
	let opened: (ms: number) => void = () => {};
	const opening = new Promise<number>((resolve) => {
		opened = resolve;
	});
	const page: InPage = { opening, candidate: 0, events: [], expected: [] };
	// Called once, when the LCP is final: at the first input after the page has painted.
	vitals.onLCP((m) => opened(m.value));
	// Called for every new candidate (`reportAllChanges`, its README).
	vitals.onLCP(
		(m) => {
			page.candidate = m.entries.at(-1)?.size ?? 0;
		},
		{ reportAllChanges: true },
	);
	new PerformanceObserver((list) => {
		for (const e of list.getEntries() as PerformanceEventTiming[]) {
			if (e.interactionId) page.events.push({ name: e.name, start: e.startTime, duration: e.duration });
		}
	}).observe({ type: 'event', durationThreshold: threshold, buffered: true });
	// The window's own listeners, in the bubbling phase: they run after the app's.
	for (const name of ['pointerdown', 'pointerup', 'click', 'keydown', 'keypress', 'keyup']) {
		addEventListener(name, (e) => {
			if (e.isTrusted && performance.now() - e.timeStamp >= threshold)
				page.expected.push({ name, start: e.timeStamp });
		});
	}
	Object.assign(window, { __vitals: page });
}

/**
 * web-vitals' standard build (its README, "Build options"), as a classic script: `var webVitals`. Not the
 * attribution build, which its README recommends only where its attribution is read: the check reads none.
 */
const webVitals = fs.readFileSync(
	path.join(path.dirname(createRequire(import.meta.url).resolve('web-vitals')), 'web-vitals.iife.js'),
	'utf8',
);

/** The init script of every page the check opens. */
export const IN_PAGE = `${webVitals}\n;(${collect.toString()})(webVitals, ${LEAST_THRESHOLD});`;

/** Wait until the library is on screen: no spinner, and `count` tiles (or the empty library's heading). */
export async function onScreen(page: Page, count: number): Promise<void> {
	await page.waitForFunction(
		(n) => {
			const main = document.querySelector('main');
			if (!main || main.querySelector('[role="status"]')) return false;
			const grid = main.querySelector('.grid');
			return n === 0 ? !grid && !!main.querySelector('h2') : grid?.childElementCount === n;
		},
		count,
		{ polling: 'raf' },
	);
}

/**
 * Runs in the page: waits until every image within the screen has loaded and been decoded (one that does
 * not load is never painted, and is left out), and gives the largest one's visible area, in whole CSS px²
 * (the browser rounds the size it reports for an LCP candidate).
 */
async function decodedInView(): Promise<number> {
	const area = (img: HTMLImageElement) => {
		const r = img.getBoundingClientRect();
		const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
		const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
		return w > 0 && h > 0 ? Math.floor(w * h) : 0;
	};
	const inView = [...document.images].filter((img) => area(img) > 0);
	const shown = await Promise.all(
		inView.map((img) =>
			img.decode().then(
				() => area(img),
				() => 0,
			),
		),
	);
	return Math.max(0, ...shown);
}

/**
 * The page's Largest Contentful Paint, once the library is on screen. The browser stops looking for a
 * larger element at the first input, and web-vitals reports the value then; so the check waits until the
 * browser has reported a candidate at least as large as every image within the screen, loaded and
 * decoded (`decodedInView`), and then presses a key that does nothing in the app (Shift) and reads the
 * value. Two frames and an idle moment after the images were decoded were not enough: in 3 of 55
 * openings the art was painted after the key, and the LCP was the header's title.
 */
export async function opening(page: Page): Promise<number> {
	const largest = await page.evaluate(decodedInView);
	await page.evaluate(async (largest) => {
		const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		while ((window as unknown as { __vitals: InPage }).__vitals.candidate < largest) await frame();
	}, largest);
	await page.keyboard.press('Shift');
	return page.evaluate(() => (window as unknown as { __vitals: InPage }).__vitals.opening);
}

/**
 * Wait until a page has settled from its opening (README.md, "How many runs"): every image within the
 * screen loaded and decoded, as `opening` waits for them, then an idle callback. An item's runs start only
 * then; no time is set.
 */
export async function settled(page: Page): Promise<void> {
	await page.evaluate(decodedInView);
	await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve())));
}

/**
 * The Event Timing duration of the interaction `action` makes: from its input to the next frame painted,
 * the longest entry of the interaction. An interaction ends with the event `ends`, a tap with its
 * `click`, a key with its `keyup` (the specification's pointer and keyboard interactions); it is read
 * once that event has been handled, every entry sure to come (`InPage.expected`) has come, and then two
 * frames have been painted (the check's own wait) and the page has been idle (web-vitals waits for an idle
 * callback before it reads INP's entries), for the entries of short handlers whose next paint was late.
 * The browser must have counted the interaction (`performance.interactionCount` risen); one with no entry
 * by then was below the threshold (`BELOW_THRESHOLD`).
 */
export async function interaction(
	page: Page,
	ends: 'click' | 'keyup',
	action: () => Promise<unknown>,
): Promise<number> {
	// What came before (a tap that focused a field) reported first, the same way.
	const before = await page.evaluate(async (ends) => {
		const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		await frame();
		await frame();
		await new Promise((resolve) => requestIdleCallback(resolve));
		const { events, expected } = (window as unknown as { __vitals: InPage }).__vitals;
		events.length = 0;
		expected.length = 0;
		// After the app's own listeners, and after `collect`'s, which were added first.
		const ended = new Promise((resolve) => addEventListener(ends, resolve, { once: true }));
		Object.assign(window, { __ended: ended });
		return { at: performance.now(), count: performance.interactionCount };
	}, ends);
	await action();
	return page.evaluate(
		async ({ at, count, below }) => {
			const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
			await (window as unknown as { __ended: Promise<unknown> }).__ended;
			const { events, expected } = (window as unknown as { __vitals: InPage }).__vitals;
			const came = (x: { name: string; start: number }) =>
				events.some((e) => e.name === x.name && e.start === x.start);
			while (!expected.every(came)) await frame();
			await frame();
			await frame();
			await new Promise((resolve) => requestIdleCallback(resolve));
			if (performance.interactionCount === count) throw new Error('perf: the action made no interaction');
			const mine = events.filter((e) => e.start >= at);
			return mine.length > 0 ? Math.max(...mine.map((e) => e.duration)) : below;
		},
		{ ...before, below: BELOW_THRESHOLD },
	);
}

/** A tap: the finger down for this long. */
const TAP_MS = 60;
/** One tap this long after the one before, whatever the page is doing. */
const TAP_EVERY_MS = 700;

/**
 * Taps at `point`, `count` of them at a steady pace, each sent through the DevTools session without waiting
 * for the page (Playwright's `tap` first checks the element in the page, which needs the page's thread, so
 * a tap of its own is never sent while that thread is held), and the Event Timing duration of each, taken as
 * `interaction` takes it: the longest entry of its interaction, or `BELOW_THRESHOLD` when it has none. A
 * tap's events carry the time it was sent, so an entry belongs to the last tap sent before it, give or take
 * half the pace (the browser rounds the times it reports). `meanwhile` runs before each tap. The entries are
 * read once the page has handled every tap, as `interaction` reads them; every tap must have been counted as
 * an interaction.
 */
export async function taps(
	page: Page,
	point: { x: number; y: number },
	count: number,
	meanwhile: () => Promise<unknown>,
): Promise<number[]> {
	const cdp = await page.context().newCDPSession(page);
	const { origin, before } = await page.evaluate(() => {
		const { events, expected } = (window as unknown as { __vitals: InPage }).__vitals;
		events.length = 0;
		expected.length = 0;
		return { origin: performance.timeOrigin, before: performance.interactionCount };
	});
	const touch = (type: 'touchStart' | 'touchEnd', at: number) =>
		cdp.send('Input.dispatchTouchEvent', {
			type,
			timestamp: at / 1000,
			touchPoints: type === 'touchEnd' ? [] : [point],
		});
	const starts: number[] = [];
	const sent: Promise<unknown>[] = [];
	for (let n = 0; n < count; n++) {
		await meanwhile();
		const at = Date.now();
		starts.push(at - origin);
		sent.push(touch('touchStart', at));
		await sleep(TAP_MS);
		sent.push(touch('touchEnd', at + TAP_MS));
		await sleep(TAP_EVERY_MS - TAP_MS);
	}
	await Promise.all(sent);
	await cdp.detach();
	const events = await page.evaluate(
		async ({ before, count }) => {
			const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
			const { events, expected } = (window as unknown as { __vitals: InPage }).__vitals;
			const came = (x: { name: string; start: number }) =>
				events.some((e) => e.name === x.name && e.start === x.start);
			while (!expected.every(came)) await frame();
			await frame();
			await frame();
			await new Promise((resolve) => requestIdleCallback(resolve));
			const made = performance.interactionCount - before;
			if (made !== count) throw new Error(`perf: ${count} taps made ${made} interactions`);
			return events;
		},
		{ before, count },
	);
	const tapOf = (start: number) => starts.findLastIndex((s) => s <= start + TAP_EVERY_MS / 2);
	return starts.map((_, n) => {
		const mine = events.filter((e) => tapOf(e.start) === n);
		return mine.length > 0 ? Math.max(...mine.map((e) => e.duration)) : BELOW_THRESHOLD;
	});
}

/** Before a flow: the page's marks and measures cleared, so that the next two are the flow's. */
export async function clearMarks(page: Page): Promise<void> {
	await page.evaluate(() => {
		performance.clearMarks();
		performance.clearMeasures();
	});
}

/**
 * The User Timing measure of a flow, from its `start` mark (the first since the marks were cleared) to
 * the first `end` mark after it, both set by the app (README.md, "The marks"); it waits for them.
 */
export function measured(page: Page, [start, end]: readonly string[]): Promise<number> {
	return page.evaluate(
		([start, end]) =>
			new Promise<number>((resolve) => {
				new PerformanceObserver((_, observer) => {
					const from = performance.getEntriesByName(start!, 'mark')[0];
					const to =
						from && performance.getEntriesByName(end!, 'mark').find((m) => m.startTime >= from.startTime);
					if (!to) return;
					observer.disconnect();
					resolve(
						performance.measure(`${start} to ${end}`, { start: from.startTime, end: to.startTime }).duration,
					);
				}).observe({ type: 'mark', buffered: true });
			}),
		[start, end],
	);
}

/** The User Timing measure of the flow `action` sets going, between the app's marks `marks`. */
export async function flow(
	page: Page,
	marks: readonly string[],
	action: () => Promise<unknown>,
): Promise<number> {
	await clearMarks(page);
	await action();
	return measured(page, marks);
}
