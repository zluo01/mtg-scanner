/**
 * `make perf` (README.md): one server, the working tree's, on a scratch library of 3,500 cards; each
 * request of the list sent by one autocannon call of a fixed number of requests; the server's start
 * timed over 10 starts; the interface's items. With no saved file, or with UPDATE=1, the results are
 * saved as the baseline; with one, each is shown against it, the server's requests compared by
 * autocannon-compare. It reports and does not fail by a verdict.
 *
 *   cd app && DATA_DIR=... node integ/perf/run.ts
 */
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import autocannon, { type Options, type Request, type Result } from 'autocannon';
import compare, { type Compared } from 'autocannon-compare';
import type { Figure, Item, Measured, Session } from './session.ts';

// The run holds every place of the harness itself (session.ts), as harness/measure.ts does: set before the
// harness loads, so that its servers take no place of their own (they would wait for this process).
process.env.INTEG_MEASURING = '1';
const { APP, BUILD } = await import('../harness/config.ts');
const { indexOf } = await import('../harness/server.ts');
const { JPEG, LIBRARY, load, NOTHING, openSession, remove, rssOf } = await import('./session.ts');

/**
 * Requests per call; for the slow ones (a scan, the import of the whole library, a file of megabytes);
 * server starts.
 */
const REQUESTS = 1000;
const SLOW = 100;
const STARTS = 10;
/** The owner's rule: at most two devices at once. Every call uses two connections. */
const DEVICES = 2;

const FILE = path.join(import.meta.dirname, 'baseline.json');
const CSV = { 'content-type': 'text/csv' };

/**
 * One autocannon call against the server. No warm-up: autocannon's own repeats the whole call (with
 * `amount` it sends the same number of requests again), which doubles the run for a first few cold answers.
 */
async function bench(
	s: Session,
	name: string,
	{ path: to = '/', ...options }: Omit<Options, 'url'> & { path?: string },
) {
	const result = await autocannon({ url: s.server.url + to, connections: DEVICES, ...options });
	if (result.errors + result.timeouts + result.non2xx > 0) {
		throw new Error(
			`perf: ${name}: ${result.errors} errors, ${result.timeouts} timeouts, ${JSON.stringify(result.statusCodeStats)}`,
		);
	}
	const { p50, p90, p97_5, p99 } = result.latency;
	return { figures: { p50, p90, p97_5, p99, rps: result.requests.average }, result };
}

const item = (name: string, measure: (s: Session) => Promise<Measured>): Item => ({ name, measure });
const get = (name: string, to: (s: Session) => string, amount = REQUESTS) =>
	item(name, (s) => bench(s, name, { path: to(s), amount }));
const scan = (name: string, turned: boolean) =>
	item(name, (s) =>
		bench(s, name, {
			path: '/api/identify',
			method: 'POST',
			headers: JPEG,
			body: turned ? s.files.referenceTurned : s.files.reference,
			amount: SLOW,
		}),
	);

/**
 * The cards add-card adds, by id: delete-card, the next item, deletes them, which is add-card's clean-up
 * as well. Each add is a new card id and the next printing of the index the library does not hold (it
 * keeps one row per printing, so a printing it holds would only take a copy more), set by autocannon's
 * `setupRequest`.
 */
const added: string[] = [];
async function addCards(s: Session, name: string): Promise<Measured> {
	const held = new Set((await s.cards(s.server)).map((c) => c.scryfall_id));
	const unheld = [...(await indexOf()).byId.keys()].filter((id) => !held.has(id));
	const add: Request = {
		method: 'POST',
		headers: JPEG,
		body: s.files.reference,
		setupRequest: (request) => {
			const id = randomUUID();
			added.push(id);
			return { ...request, path: `/api/cards?card_id=${id}&scryfall_id=${unheld[added.length - 1]}&foil=0` };
		},
	};
	return bench(s, name, { requests: [add], amount: REQUESTS });
}
async function deleteCards(s: Session, name: string): Promise<Measured> {
	let next = 0;
	const drop: Request = {
		method: 'DELETE',
		setupRequest: (request) => ({ ...request, path: `/api/cards/${added[next++]}` }),
	};
	const measured = await bench(s, name, { requests: [drop], amount: added.length });
	added.length = 0;
	return measured;
}

/** Nearest-rank percentile of a few times. */
const at = (sorted: number[], p: number) => sorted[Math.ceil((p / 100) * sorted.length) - 1]!;

const SERVER: Item[] = [
	item(`server-start | the ${LIBRARY}-card library in place`, async (s) => {
		const dir = await s.library(true);
		const times: number[] = [];
		for (let n = 0; n < STARTS; n++) {
			const t0 = performance.now();
			const started = await s.start(dir);
			await s.send(started, '/api/library');
			times.push(performance.now() - t0);
			await started.stop();
		}
		fs.rmSync(dir, { recursive: true, force: true });
		const sorted = [...times].sort((a, b) => a - b);
		const [p50, p90, p97_5, p99] = [50, 90, 97.5, 99].map((p) => at(sorted, p));
		return { figures: { p50, p90, p97_5, p99 }, result: { times } };
	}),
	scan('identify | one pass, two devices', false),
	scan('identify | two passes, two devices', true),
	get('load-library | the whole library', () => '/api/library'),
	item('add-card | a new card with its photo', (s) => addCards(s, 'add-card')),
	// Right after add-card: deletes the cards it added.
	item('delete-card | a card with its photo', (s) => deleteCards(s, 'delete-card')),
	item('change-card | one copy more, then one fewer', async (s) => {
		const to = `/api/cards/${(await s.cards(s.server))[0]!.card_id}`;
		const change = (count_change: number) => ({
			path: to,
			method: 'PUT',
			body: JSON.stringify({ count_change }),
		});
		// Each connection sends as many of one as of the other: the count ends where it began.
		const headers = { 'content-type': 'application/json' };
		return bench(s, 'change-card', { headers, requests: [change(1), change(-1)], amount: REQUESTS });
	}),
	...['Lightning Bolt', 'lightnig bolt', 'm11 146', NOTHING].map((q) =>
		get(`card-search | "${q}"`, () => `/api/search?q=${encodeURIComponent(q)}`),
	),
	item(
		'import-collection | 1 row: its card added by the first request, set again by the others',
		async (s) => {
			const measured = await bench(s, 'import-collection, 1 row', {
				path: '/api/import?mode=set',
				method: 'POST',
				headers: CSV,
				body: s.files.row,
				amount: REQUESTS,
			});
			await remove(s, s.files.kor.scryfall_id);
			return measured;
		},
	),
	item(`import-collection | ${LIBRARY} rows into the library that holds them`, (s) =>
		bench(s, `import-collection, ${LIBRARY} rows`, {
			path: '/api/import?mode=set',
			method: 'POST',
			headers: CSV,
			body: s.files.library,
			amount: SLOW,
		}),
	),
	get('export-collection | Moxfield', () => '/api/export?format=moxfield'),
	get('serve-file | the shell', () => '/'),
	get('serve-file | the detector model', () => '/models/card-detector.onnx', SLOW),
	get(
		'serve-file | the onnxruntime wasm',
		() => `/assets/${fs.readdirSync(path.join(BUILD, 'assets')).find((f) => f.endsWith('.wasm'))}`,
		SLOW,
	),
];

// ---------------------------------------------------------------------------------- the run

const { WEB_ITEMS, webComparison } = await import('./behaviours-web.ts');
const ITEMS: Item[] = [...SERVER, ...WEB_ITEMS];
const update = process.env.UPDATE === '1';
/** The server's resident memory in bytes: once it is ready, and after its last request of the list. */
type Memory = { ready: number; afterRequests: number };
type Saved = {
	savedAt: string;
	commit: string;
	machine: object;
	memory?: Memory;
	items: Record<string, Measured>;
};
const saved: Saved | null = !update && fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : null;

const started = performance.now();
const loads = [{ when: 'start', load: load() }];
const s = await openSession();
const memory: Memory = { ready: rssOf(s.server.pid), afterRequests: 0 };
const now: Record<string, Measured> = {};
try {
	for (const it of ITEMS) {
		const t0 = performance.now();
		now[it.name] = await it.measure(s);
		if (it === SERVER.at(-1)) memory.afterRequests = rssOf(s.server.pid);
		console.log(
			`perf: ${it.name}: ${((performance.now() - t0) / 1000).toFixed(1)} s; load ${load().join(' ')}`,
		);
	}
	loads.push({ when: 'end', load: load() });
} finally {
	await s.close();
}

const isBench = (m?: Measured): m is Measured & { result: Result } =>
	!!m && typeof (m.result as Result).latency === 'object';
const compared = new Map<string, Compared>();
for (const it of ITEMS) {
	const was = saved?.items[it.name];
	if (isBench(was) && isBench(now[it.name]))
		compared.set(it.name, compare(now[it.name]!.result as Result, was.result));
}

const fmt = (v?: number) => (v === undefined ? '' : v.toFixed(1));
const pct = (a?: number, b?: number) =>
	a === undefined || !b ? '' : ` (${a >= b ? '+' : ''}${((100 * (a - b)) / b).toFixed(1)}%)`;
const cell = (name: string, f: Figure) => {
	const n = now[name]!.figures[f];
	const was = saved?.items[name]?.figures[f];
	return saved ? `${fmt(was)} -> ${fmt(n)}${pct(n, was)}` : fmt(n);
};
const said = (c: Compared['latency']) => `${c.difference} p ${c.pValue.toPrecision(2)}${c.significant}`;
const head = ['behaviour | setting', 'p50 ms', 'p90', 'p97.5', 'p99', 'req/s'];
if (compared.size > 0) head.push('latency', 'requests', 'throughput', 'verdict');
const rows = ITEMS.map((it) => {
	const row = [it.name, ...(['p50', 'p90', 'p97_5', 'p99', 'rps'] as const).map((f) => cell(it.name, f))];
	const c = compared.get(it.name);
	if (compared.size > 0) {
		const verdict = c ? (c.aWins ? 'now wins' : c.bWins ? 'saved wins' : 'equal') : '';
		row.push(c ? said(c.latency) : '', c ? said(c.requests) : '', c ? said(c.throughput) : '', verdict);
	}
	return row;
});
const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
const line = (r: string[]) => r.map((v, i) => v.padEnd(widths[i]!)).join('  ');
console.log(`\n${line(head)}\n${rows.map(line).join('\n')}`);

const mib = (b?: number) => (b === undefined ? undefined : b / 2 ** 20);
const held = (k: keyof Memory) =>
	saved?.memory
		? `${fmt(mib(saved.memory[k]))} -> ${fmt(mib(memory[k]))}${pct(mib(memory[k]), mib(saved.memory[k]))}`
		: fmt(mib(memory[k]));
console.log(
	`\nthe server's memory (MiB): once ready ${held('ready')}; after the requests ${held('afterRequests')}`,
);
if (saved) {
	// A request the saved run has and the list no longer has, and one the list has that the saved run lacks.
	const gone = Object.keys(saved.items).filter((k) => !ITEMS.some((it) => it.name === k));
	const fresh = ITEMS.filter((it) => !saved.items[it.name]).map((it) => it.name);
	if (gone.length + fresh.length > 0) {
		console.log(
			`perf: in the saved run, not measured now: ${gone.join('; ') || 'none'}; measured now, not in the saved run: ${fresh.join('; ') || 'none'}`,
		);
	}
}

const commit = execSync('git describe --always --dirty', { cwd: APP, encoding: 'utf8' }).trim();
const minutes = ((performance.now() - started) / 60000).toFixed(1);
if (!saved) {
	const machine = { cpus: os.availableParallelism(), load: loads };
	const out = { savedAt: new Date().toISOString(), commit, machine, memory, items: now };
	fs.writeFileSync(FILE, `${JSON.stringify(out, null, '\t')}\n`);
	console.log(`\nperf: ${commit}; ${minutes} min; saved as the baseline: ${FILE}`);
} else {
	// The interface's items, compared their own way (behaviours-web.ts).
	console.log(`\n${webComparison(saved.items, now)}`);
	// A report, not a gate (README.md, "Reading the tables"): no verdict fails the run.
	console.log(
		`\nperf: ${commit} against ${saved.commit} saved ${saved.savedAt}; ${minutes} min; load ${loads.map((l) => `${l.when} ${l.load.join(' ')}`).join('; ')}`,
	);
}
