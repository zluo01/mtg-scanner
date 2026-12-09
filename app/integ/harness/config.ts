/**
 * Settings of the integration tests, read from the environment once. Nothing here writes; every
 * path the harness writes to is under SCRATCH or PORT_LOCKS, outside the repository.
 *
 *   DATA_DIR        Holds the real index/ and models/. Required. Only linked, never written.
 *   INTEG_APP       The application under test, an app/ directory (default: the one holding this file).
 *   INTEG_TRAINING  The training/ directory with make_test_scenes.py (default: beside INTEG_APP).
 *   INTEG_SCRATCH   Builds, photos, data directories and logs (default: <tmp>/mtg-scanner-integ). Each
 *                   run has a folder of its own there, `run-<pid of run.ts>`, so runs at once keep apart.
 *   INTEG_RUN       That folder; run.ts sets it for the processes it starts.
 *   INTEG_RUNNER    The pid of the run's run.ts; run.ts sets it for the processes it starts (below).
 *   INTEG_PORTS     Ports the servers may use, "first-last" (default 3301-3329). The port locks are one
 *                   folder for every run on the machine (<tmp>/mtg-scanner-integ-ports), whatever its scratch.
 *   INTEG_HOST      The machine's LAN address (default: its first non-internal IPv4 address).
 *   INTEG_PYTHON    How to run the training environment's Python (default: conda run -n learning python -s).
 *   CHROMIUM        The installed Chromium (default: chromium-browser on the PATH).
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const env = process.env;

/**
 * run.ts listens on this Linux abstract socket, its name followed by run.ts's pid. Every process it
 * starts that loads the harness holds a connection to it, and exits when run.ts tells it to (a run cut
 * off) or is gone, however it went (the system closes the connection then). Exiting, it kills the
 * servers it started (server.ts) and the browsers (Playwright's own exit handler).
 */
export const RUNNER_SOCKET = '\0mtg-scanner-integ-run-';
if (env.INTEG_RUNNER) {
	net
		.connect(RUNNER_SOCKET + env.INTEG_RUNNER)
		.on('data', () => process.exit(1))
		.on('close', () => process.exit(1))
		.on('error', () => {})
		.unref();
}

function required(name: string): string {
	const value = env[name];
	if (!value) throw new Error(`integ: ${name} is not set (see app/integ/README.md)`);
	return value;
}

function onPath(binary: string): string {
	for (const dir of (env.PATH ?? '').split(path.delimiter)) {
		const candidate = path.join(dir, binary);
		if (fs.existsSync(candidate)) return candidate;
	}
	return binary;
}

function lanAddress(): string {
	for (const list of Object.values(os.networkInterfaces())) {
		for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
	}
	throw new Error('integ: no LAN address found; set INTEG_HOST');
}

function portRange(text: string): number[] {
	const [first, last] = text.split('-').map(Number);
	if (!first || !last || last < first)
		throw new Error(`integ: INTEG_PORTS must be "first-last", got "${text}"`);
	return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** The application under test: its `server/src/index.ts` is run and its `web/` is built. */
export const APP = path.resolve(env.INTEG_APP ?? path.join(import.meta.dirname, '../..'));
export const TRAINING = path.resolve(env.INTEG_TRAINING ?? path.join(APP, '../training'));
/** Read lazily: the route check and a test file's import need no data. */
export const data = (): string => path.resolve(required('DATA_DIR'));
export const SCRATCH = path.resolve(env.INTEG_SCRATCH ?? path.join(os.tmpdir(), 'mtg-scanner-integ'));
/** This run's own folder; a run removes those of runs that have ended when it starts (prepare.ts). */
export const RUN = path.resolve(env.INTEG_RUN ?? path.join(SCRATCH, `run-${process.pid}`));
/** The web app, built from APP once per run. */
export const BUILD = path.join(RUN, 'dist');
/** The test photos, generated once per run. */
export const PHOTOS = path.join(RUN, 'photos');
/** Data directories and server logs of the tests, kept until a later run starts. */
export const RUNS = path.join(RUN, 'data');
export const PORTS = portRange(env.INTEG_PORTS ?? '3301-3329');
/** The five viewports of Phase 6, Configuration, by the names tests and the maps use (web.ts has their numbers). */
export const VIEWPORT_NAMES = ['phone', 'tablet', '1080p', '2k', '4k'] as const;
export type Viewport = (typeof VIEWPORT_NAMES)[number];

/** The viewport a 2b test's title names (`<route id> at <viewport>: ...`), if it names one. */
export function titleViewport(title: string): Viewport | undefined {
	const named = /^\S+ at (\w+):/.exec(title)?.[1];
	return VIEWPORT_NAMES.find((vp) => vp === named);
}
/** Shared by every run on the machine, so that two runs with their own scratch folders share the ports. */
export const PORT_LOCKS = path.join(os.tmpdir(), 'mtg-scanner-integ-ports');
export const LAN_HOST = env.INTEG_HOST ?? lanAddress();
export const PYTHON = (env.INTEG_PYTHON ?? 'conda run -n learning python -s').split(' ');
export const CHROMIUM = env.CHROMIUM ?? onPath('chromium-browser');

/**
 * How Chromium is launched for layer 2b: the installed browser (Playwright downloads none), and card
 * art from the internet refused by a host rule whatever a test routes (Phase 6, Determinism).
 */
export const LAUNCH = {
	executablePath: CHROMIUM,
	args: ['--host-resolver-rules=MAP cards.scryfall.io ~NOTFOUND'],
};

type Measured = { waitMs: number; testBytes: number; machine: { jobsAtOnce: number } };
const MEASURED_FILE = path.join(import.meta.dirname, '../measured.json');
const lastMeasured: Measured | null = fs.existsSync(MEASURED_FILE)
	? JSON.parse(fs.readFileSync(MEASURED_FILE, 'utf8'))
	: null;
/** Written by `harness/measure.ts` (README.md, "Measurements"); while it measures, there is none. */
const measured: Measured | null = env.INTEG_MEASURING ? null : lastMeasured;
if (!env.INTEG_MEASURING && !measured) throw new Error(`integ: no ${MEASURED_FILE}; measure.ts writes it`);

/**
 * The places for a test at once, shared by every test of every run on the machine: as many as ran at
 * once when WAIT_MS was measured, since the bound holds for that load and no more (server.ts takes
 * one for each test). measure.ts holds them all while it measures. A place is a Linux abstract
 * socket of this name and number: the system gives it back when its holder ends, however it ends.
 */
export const SLOTS = lastMeasured?.machine.jobsAtOnce ?? 0;
export const SLOT_NAME = '\0mtg-scanner-integ-slot-';

/**
 * The longest any single awaited event may take before it is taken as not going to happen: a
 * server's start or stop, a request, a scan in the browser, a condition on the screen. Unbounded
 * while measuring.
 */
export const WAIT_MS: number = measured?.waitMs ?? Number.POSITIVE_INFINITY;

/**
 * The memory this run can still have, now: what the system has available, or less if the run sits
 * in a control group with a memory limit (a container, a capped systemd scope) nearer to it.
 */
export function memoryAvailable(): number {
	const kb = /MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))?.[1];
	let available = kb ? Number(kb) * 1024 : os.freemem();
	const own = /^0::(.*)$/m.exec(
		fs.existsSync('/proc/self/cgroup') ? fs.readFileSync('/proc/self/cgroup', 'utf8') : '',
	);
	for (let group = own?.[1]; group && group !== '/'; group = path.dirname(group)) {
		const dir = path.join('/sys/fs/cgroup', group);
		const read = (name: string) =>
			fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8').trim() : 'max';
		const max = read('memory.max');
		if (max !== 'max') available = Math.min(available, Number(max) - Number(read('memory.current')));
	}
	return available;
}

/**
 * How many tests run at once (2a files, 2b workers): as many as fit in the memory free at the start
 * of the run, each taking the measured peak of one test (a server and a browser); at most one per
 * port; and no more than ran at once when WAIT_MS was measured, since the bound holds for that load.
 */
export function jobs(perTest = measured?.testBytes ?? Number.POSITIVE_INFINITY): number {
	const fit = Math.floor(memoryAvailable() / perTest);
	return Math.max(1, Math.min(PORTS.length, fit, measured?.machine.jobsAtOnce ?? fit));
}
