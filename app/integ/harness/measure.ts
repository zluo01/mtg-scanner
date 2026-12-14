/**
 * Measures what the harness's two numbers come from and writes them to `measured.json`. Run it on
 * the machine the tests run on; it waits for every harness test on the machine to end and runs alone:
 *
 *   DATA_DIR=... node integ/harness/measure.ts
 *
 * A job is a test's worth of work: a server's start, an identify request, a browser that opens the
 * app at the phone, scans a single card and adds it, and the server's stop; each of these six events
 * is timed. An event a test awaits that the job does not hold is added to the job.
 *
 * First one job alone, once, for the memory a test takes: `testBytes` is the peaks of the server and
 * of the job's own process (which has read the index for the end-of-route check) plus the browser's
 * resident memory. It gives the number of jobs that fit at once (`jobs` in config.ts); the rounds,
 * which run that many at once, are its check.
 *
 * Then rounds of that many jobs at once, the load of a real run. A job's total is the sum of its
 * six times; the bound of a set of rounds is the longest job total in them: no single wait may
 * take longer than a whole test's worth of work has ever taken. One round is taken; then, again and
 * again, as many rounds more as have been taken so far, until no single event of any job in the new
 * rounds is past the bound of the rounds before them. `waitMs` is the bound of every round taken.
 * No count is typed in. The study the rule comes from, and the rule it replaced, are in
 * `stopping-rule.json` (README.md, "Measurements").
 *
 * The machine's load average is recorded with the numbers (at the start and after each round).
 */
process.env.INTEG_MEASURING = '1';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { chromium } = await import('@playwright/test');
const { jobs, LAUNCH, memoryAvailable, SLOTS } = await import('./config.ts');
const { prepare } = await import('./prepare.ts');
const { photo, request, startServer, storeProblems, takeSlot } = await import('./server.ts');
const { VIEWPORTS } = await import('./web.ts');

/** One job's time for each event, in whole ms. */
type Times = Record<string, number>;
const rounds: Times[][] = [];
/** The load average over 1, 5 and 15 minutes, as `uptime` gives it. */
const load = () => os.loadavg().map((l) => Number(l.toFixed(2)));
const loads: { when: string; load: number[] }[] = [{ when: 'start', load: load() }];

/** Resident memory of `pid` and every process below it, from /proc (bytes; VmHWM, the peak, for one). */
function treeBytes(root: number, field: 'VmRSS' | 'VmHWM'): number {
	const parent = new Map<number, number>();
	for (const d of fs.readdirSync('/proc')) {
		if (!/^\d+$/.test(d)) continue;
		try {
			const stat = fs.readFileSync(`/proc/${d}/stat`, 'utf8');
			parent.set(Number(d), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
		} catch {
			// gone
		}
	}
	const below = (pid: number): boolean => pid === root || (parent.has(pid) && below(parent.get(pid)!));
	let total = 0;
	for (const pid of parent.keys()) {
		if (!below(pid)) continue;
		try {
			const kb = new RegExp(`${field}:\\s+(\\d+)`).exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1];
			total += Number(kb ?? 0) * 1024;
		} catch {
			// gone
		}
	}
	return total;
}

/** One test's worth of work, timed; with `alone`, also the memory it took (only then is it its own). */
async function job(alone: boolean): Promise<{ bytes: number; times: Times }> {
	const times: Times = {};
	const time = async <T>(event: string, work: () => Promise<T>): Promise<T> => {
		const t0 = performance.now();
		const result = await work();
		times[event] = Math.round(performance.now() - t0);
		return result;
	};
	const ends: (() => Promise<void>)[] = [];
	const server = await time('server start', () => startServer({ after: async (fn) => void ends.push(fn) }));
	await time('identify request', () =>
		request(server, '/api/identify', {
			method: 'POST',
			headers: { 'content-type': 'image/jpeg' },
			body: fs.readFileSync(photo('single-m11-146.jpg')),
		}),
	);
	const browser = await chromium.launch({ ...LAUNCH, headless: true });
	const context = await browser.newContext({ ...VIEWPORTS.phone, reducedMotion: 'reduce' });
	context.setDefaultTimeout(0);
	context.setDefaultNavigationTimeout(0);
	const page = await context.newPage();
	await time('app open', async () => {
		await page.goto(server.lanUrl);
		await page.locator('main [role="status"]').waitFor({ state: 'detached', timeout: 0 });
	});
	const dialog = page.locator('dialog[open]');
	await page.getByRole('button', { name: 'Scan a card' }).first().tap({ timeout: 0 });
	await time('scan, single card, first of the page', async () => {
		await dialog
			.locator('input[type=file][multiple]')
			.setInputFiles(photo('single-m11-146.jpg'), { timeout: 0 });
		await dialog.getByText('1 photo', { exact: true }).waitFor({ timeout: 0 });
	});
	// Its review, opened from the list.
	await dialog.getByRole('button', { name: 'Review 1' }).tap({ timeout: 0 });
	await dialog.getByRole('listitem').getByRole('button').tap({ timeout: 0 });
	await time('add', async () => {
		await dialog.getByRole('button', { name: 'Add', exact: true }).tap({ timeout: 0 });
		await dialog.getByRole('button', { name: 'Choose photos' }).waitFor({ timeout: 0 });
	});
	// What every route ends with; it also reads the index into this process, as a test's does.
	await storeProblems(server);
	// Alone, this process's tree is itself (a test's process), one browser and one server.
	const mine = (field: string) =>
		Number(new RegExp(`${field}:\\s+(\\d+)`).exec(fs.readFileSync('/proc/self/status', 'utf8'))?.[1]) * 1024;
	const browserBytes = treeBytes(process.pid, 'VmRSS') - treeBytes(server.pid, 'VmRSS') - mine('VmRSS');
	const bytes = alone ? treeBytes(server.pid, 'VmHWM') + browserBytes + mine('VmHWM') : 0;
	await context.close();
	await browser.close();
	await time('server stop', () => server.stop());
	for (const fn of ends) await fn();
	return { bytes, times };
}

/** A job's slowest single event, which a bound must cover. */
const slowest = (times: Times) => Math.max(...Object.values(times));
/** A job's total: the sum of its events' times. */
const total = (times: Times) => Object.values(times).reduce((sum, ms) => sum + ms, 0);
/** The bound of a set of rounds: the longest job total in them. */
const boundOf = (taken: Times[][]) => Math.max(...taken.flat().map(total));

/** Each event's figures over the rounds taken, for the record. */
function events(taken: Times[][]) {
	const out: Record<string, { n: number; min: number; median: number; max: number }> = {};
	for (const event of Object.keys(taken[0]![0]!)) {
		const s = taken.flatMap((r) => r.map((t) => t[event]!)).sort((a, b) => a - b);
		out[event] = { n: s.length, min: s[0]!, median: s[s.length >> 1]!, max: s.at(-1)! };
	}
	return out;
}

// Nothing else of the harness runs while this measures: it holds every place a test takes (server.ts),
// waiting first for the tests already running on the machine, and keeps them until it exits.
for (let n = 0; n < SLOTS; n++) await takeSlot();
prepare();
const memory = memoryAvailable();
const { bytes: testBytes } = await job(true);
const k = jobs(testBytes);
console.log(
	`measure: one test takes ${(testBytes / 2 ** 30).toFixed(2)} GiB; ${k} at once; load ${load().join(' ')}`,
);

async function round(): Promise<void> {
	rounds.push((await Promise.all(Array.from({ length: k }, () => job(false)))).map((j) => j.times));
	loads.push({ when: `after round ${rounds.length}`, load: load() });
	const r = rounds.at(-1)!;
	console.log(
		`measure: round ${rounds.length}, longest job ${Math.max(...r.map(total))} ms, slowest event ${Math.max(...r.map(slowest))} ms`,
	);
}

const checks: {
	measuredOn: number;
	boundMs: number;
	checkedOn: number;
	slowestEventMs: number;
	jobsPast: number;
}[] = [];
await round();
for (;;) {
	const measuredOn = rounds.length;
	const boundMs = boundOf(rounds);
	while (rounds.length < 2 * measuredOn) await round();
	const checked = rounds.slice(measuredOn).flat();
	const jobsPast = checked.filter((t) => slowest(t) > boundMs).length;
	checks.push({
		measuredOn,
		boundMs,
		checkedOn: rounds.length - measuredOn,
		slowestEventMs: Math.max(...checked.map(slowest)),
		jobsPast,
	});
	console.log(
		`measure: the longest job of ${measuredOn} rounds, ${boundMs} ms; jobs of the next ${measuredOn} with an event past it: ${jobsPast}`,
	);
	if (jobsPast === 0) break;
}

const out = {
	waitMs: boundOf(rounds),
	testBytes,
	measuredAt: new Date().toISOString(),
	/** The rule this file was measured by (README.md, "Measurements"). */
	rule: 'the longest job total; one round, then as many again until no event of them is past the rounds before',
	machine: {
		cpus: os.availableParallelism(),
		memoryAvailable: memory,
		jobsAtOnce: k,
		/** os.loadavg(), the numbers `uptime` shows: 1, 5 and 15 minutes. */
		load: loads,
	},
	/** Each check of the bound: the rounds measured, and as many again checked against them. */
	checks,
	events: events(rounds),
	/** Every job of every round: each event's time in ms. */
	rounds,
};
fs.writeFileSync(path.join(import.meta.dirname, '../measured.json'), `${JSON.stringify(out, null, '\t')}\n`);
console.log(JSON.stringify({ ...out, rounds: `${rounds.length} rounds` }, null, 2));
