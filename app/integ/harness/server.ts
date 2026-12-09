/**
 * The real server process, for both layers. Each server runs on a scratch data directory that links
 * the real index/ and models/ and starts with an empty library. When the test ends, every server it
 * started that is still running has its database compared with its photo folder (Phase 6,
 * Components, section 2) and is stopped.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects, parquetSchema } from 'hyparquet';
import type { AddCardResponse, CardEntry, ImportMode, ImportResponse } from '../../shared/api.ts';
import {
	APP,
	BUILD,
	data,
	LAN_HOST,
	PHOTOS,
	PORT_LOCKS,
	PORTS,
	PYTHON,
	RUNS,
	SLOT_NAME,
	SLOTS,
	WAIT_MS,
} from './config.ts';

/** `work`, or a failure naming `what` once the measured bound has passed. */
export function bounded<T>(what: string, work: Promise<T>): Promise<T> {
	if (!Number.isFinite(WAIT_MS)) return work;
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new Error(`${what}: not done after ${WAIT_MS} ms, the measured bound`)),
			WAIT_MS,
		);
	});
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// ------------------------------------------------------------- data directories

/** A new data directory with the real index/ and models/ linked in (or the ones given). */
export function newDataDir(links: { index?: string; models?: string } = {}): string {
	fs.mkdirSync(RUNS, { recursive: true });
	const dir = fs.mkdtempSync(path.join(RUNS, 'data-'));
	fs.symlinkSync(links.index ?? path.join(data(), 'index'), path.join(dir, 'index'));
	fs.symlinkSync(links.models ?? path.join(data(), 'models'), path.join(dir, 'models'));
	return dir;
}

/** A generated test photo (README.md, "Photos"). */
export function photo(name: string): string {
	const file = path.join(PHOTOS, name);
	if (!fs.existsSync(file))
		throw new Error(`integ: no photo ${name} in ${PHOTOS}; integ/run.ts generates them`);
	return file;
}

// ------------------------------------------------------------------------ ports

const LOCKS = PORT_LOCKS;

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === 'EPERM';
	}
}

/**
 * Take a port of INTEG_PORTS for this process: a lock file shared by every test process of every run.
 * One process at a time decides on a port's file, inside a Linux abstract socket held as a mutex, so
 * that none reads another's file before its pid is written, nor do two take over the same stale file
 * (two tests that set out together, as the places let them, were both given one port). A process
 * that finds the mutex held leaves that port to the one holding it.
 */
async function lock(port: number): Promise<boolean> {
	const mutex = net.createServer();
	const held = await new Promise<boolean>((resolve) => {
		mutex.once('error', () => resolve(false));
		mutex.listen({ path: `\0mtg-scanner-integ-port-${port}` }, () => resolve(true));
	});
	if (!held) return false;
	try {
		return lockFile(path.join(LOCKS, String(port)));
	} finally {
		mutex.close();
	}
}

/** Create `file` holding this process's id, or take it over from a process that is gone. */
function lockFile(file: string): boolean {
	const take = () => {
		try {
			fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
			return true;
		} catch {
			return false;
		}
	};
	if (take()) return true;
	let holder = 0;
	try {
		holder = Number(fs.readFileSync(file, 'utf8'));
	} catch {
		// released in between
	}
	if (holder && alive(holder)) return false;
	// Left by a test process that is gone.
	fs.rmSync(file, { force: true });
	return take();
}

const release = (port: number) => fs.rmSync(path.join(LOCKS, String(port)), { force: true });

function bindable(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const probe = net.createServer();
		probe.once('error', () => resolve(false));
		probe.listen({ port, host: '0.0.0.0', exclusive: true }, () => probe.close(() => resolve(true)));
	});
}

async function claimPort(): Promise<number> {
	fs.mkdirSync(LOCKS, { recursive: true });
	for (const port of PORTS) {
		if (!(await lock(port))) continue;
		if (await bindable(port)) return port;
		release(port);
	}
	throw new Error(`integ: every port in INTEG_PORTS (${PORTS[0]}-${PORTS.at(-1)}) is in use`);
}

// ------------------------------------------------------------------------ slots

/** A place held: the socket that holds it, and the waiters connected to it. */
export interface Slot {
	server: net.Server;
	waiters: Set<net.Socket>;
}

/** Hold place `n`, or `null` when another process holds it. */
function holdSlot(n: number): Promise<Slot | null> {
	return new Promise((resolve) => {
		const waiters = new Set<net.Socket>();
		const server = net.createServer((socket) => {
			// A place held does not keep its process alive, nor do the waiters on it.
			socket.unref();
			if (!server.listening) return void socket.destroy();
			waiters.add(socket);
			socket.on('close', () => waiters.delete(socket));
		});
		server.once('error', () => resolve(null));
		server.listen({ path: `${SLOT_NAME}${n}` }, () => resolve({ server: server.unref(), waiters }));
	});
}

/** Wait until place `n` is free: its holder lets go or ends (the connection closes), or nobody holds it. */
function untilFree(n: number, connections: net.Socket[]): Promise<void> {
	return new Promise((resolve) => {
		const socket = net.connect({ path: `${SLOT_NAME}${n}` });
		connections.push(socket);
		socket.on('close', () => resolve());
		socket.on('error', () => resolve());
	});
}

/**
 * Who holds each place now, read from the kernel's table of sockets as `ss -xlp` reads it: the
 * listening socket of each place, then whichever process has it open (every process whose open
 * files can be read, whatever its program is called), named by its pid and its whole command line.
 */
function placeHolders(): string[] {
	const name = `@${SLOT_NAME.slice(1)}`;
	const places = new Map<string, string>();
	for (const line of fs.readFileSync('/proc/net/unix', 'utf8').split('\n')) {
		const f = line.trim().split(/\s+/);
		// Flags 00010000: a listening socket.
		if (f[3] === '00010000' && f[7]?.startsWith(name))
			places.set(`socket:[${f[6]}]`, f[7].slice(name.length));
	}
	const held: string[] = [];
	for (const pid of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
		let fds: string[] = [];
		try {
			fds = fs.readdirSync(`/proc/${pid}/fd`);
		} catch {
			continue; // gone, or not ours to read
		}
		for (const fd of fds) {
			try {
				const place = places.get(fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
				if (!place) continue;
				const command = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim();
				held.push(`place ${place}: pid ${pid} (${command})`);
			} catch {
				// closed or gone meanwhile
			}
		}
	}
	return held.sort();
}

/**
 * One of the SLOTS places for a test, shared by every run on the machine that reads the same
 * measured.json: the tests running at once, over those runs, stay at the number the bound was
 * measured at. When every place is taken, this says so once, on standard error, naming the process
 * that holds each place, and waits for one to be given back, with no limit and no polling: a test
 * that waits has not started any of its bounded waits yet. The places are Linux abstract sockets, so
 * one held by a process that is killed is free again at once.
 */
export async function takeSlot(): Promise<Slot> {
	for (let said = false; ; said = true) {
		for (let n = 1; n <= SLOTS; n++) {
			const slot = await holdSlot(n);
			if (slot) return slot;
		}
		if (!said) {
			process.stderr.write(
				`integ: pid ${process.pid} waits for one of the ${SLOTS} places for a test on this machine; ` +
					`they are held by ${placeHolders().join('; ') || 'processes gone since'}\n`,
			);
		}
		const connections: net.Socket[] = [];
		await Promise.race(Array.from({ length: SLOTS }, (_, i) => untilFree(i + 1, connections)));
		for (const c of connections) c.destroy();
	}
}

/** Give a place back: the waiters connected to it learn at once. */
export function freeSlot(slot: Slot): Promise<void> {
	for (const w of slot.waiters) w.destroy();
	return new Promise((resolve) => slot.server.close(() => resolve()));
}

/**
 * This process's place and how many of its routes use it. A test process (a 2a file, a 2b worker)
 * holds one place, whatever number of its tests run at once, so that it never waits for a place
 * while holding one.
 */
let ours: { slot: Promise<Slot>; routes: number } | null = null;

function enterSlot(): Promise<Slot> {
	ours ??= { slot: takeSlot(), routes: 0 };
	ours.routes++;
	return ours.slot;
}

async function leaveSlot(): Promise<void> {
	const held = ours!;
	if (--held.routes > 0) return;
	ours = null;
	await freeSlot(await held.slot);
}

// ----------------------------------------------------------------------- server

export interface Exit {
	code: number | null;
	signal: NodeJS.Signals | null;
	output: string;
}

export interface Server {
	/** `http://127.0.0.1:<port>`, for requests from the test itself. */
	readonly url: string;
	/** `http://<LAN address>:<port>`: an insecure context, as on the phone. */
	readonly lanUrl: string;
	readonly port: number;
	readonly dataDir: string;
	/** The process id (a signal of the test's own goes through `stop(signal)`; see there). */
	readonly pid: number;
	readonly running: boolean;
	/** Everything the process wrote to stdout and stderr so far, one line each. */
	output(): string;
	/** The first output line matching `pattern`, waiting for it if it has not come yet. */
	waitForOutput(pattern: RegExp): Promise<string>;
	/**
	 * Send `signal` (SIGTERM unless told otherwise) and wait, within the bound, for the exit. It sends
	 * its signal every time it is called on a running server, so a test's own signal is
	 * `stop(signal)`, whose promise may be kept and awaited later (after the work in flight); a signal
	 * sent to `pid` beside it is a second signal, and the app's handlers run once. A server that
	 * listened and then exited without `stop()` fails the route.
	 */
	stop(signal?: NodeJS.Signals): Promise<Exit>;
}

export interface ServerOptions {
	/**
	 * The process environment on top of the harness's own (PATH, HOME, DATA_DIR = the data
	 * directory, PORT = a port of INTEG_PORTS, WEB_DIST = the run's build); `undefined` unsets one.
	 */
	env?: Record<string, string | undefined>;
	/** Start on this data directory (a restart); default: a new one, with an empty library. */
	dataDir?: string;
}

/** What runs a function when the test ends: node:test's `t`, or the 2b fixtures. */
export interface TestEnd {
	after(fn: () => Promise<void>): void;
}

export type Launch = { started: true; server: Server } | { started: false; exit: Exit };

const children = new Set<ServerProcess>();
process.on('exit', () => {
	for (const c of children) c.kill('SIGKILL');
});

class ServerProcess implements Server {
	readonly dataDir: string;
	url = '';
	lanUrl = '';
	port = 0;
	readonly listening: Promise<true>;
	readonly exited: Promise<Exit>;
	#child: ReturnType<typeof spawn>;
	#lines: string[] = [];
	#waiters: { pattern: RegExp; resolve: (line: string) => void }[] = [];
	#running = true;
	/** The test called stop(). */
	stoppedByTest = false;

	constructor(child: ReturnType<typeof spawn>, dataDir: string, claimed: number) {
		this.#child = child;
		this.dataDir = dataDir;
		children.add(this);
		const log = fs.createWriteStream(path.join(dataDir, 'server.log'), { flags: 'a' });
		let listening: (v: true) => void = () => {};
		this.listening = new Promise((resolve) => {
			listening = resolve;
		});
		const onLine = (line: string) => {
			this.#lines.push(line);
			log.write(`${line}\n`);
			const m = /Listening on http:\/\/\S+:(\d+)/.exec(line);
			if (m && !this.port) {
				this.port = Number(m[1]);
				this.url = `http://127.0.0.1:${this.port}`;
				this.lanUrl = `http://${LAN_HOST}:${this.port}`;
				listening(true);
			}
			for (const w of this.#waiters.filter((w) => w.pattern.test(line))) w.resolve(line);
			this.#waiters = this.#waiters.filter((w) => !w.pattern.test(line));
		};
		if (child.stdout) createInterface({ input: child.stdout }).on('line', onLine);
		if (child.stderr) createInterface({ input: child.stderr }).on('line', onLine);
		this.exited = new Promise((resolve) => {
			child.on('close', (code, signal) => {
				this.#running = false;
				children.delete(this);
				release(claimed);
				log.end();
				resolve({ code, signal, output: this.output() });
			});
		});
	}

	get running(): boolean {
		return this.#running;
	}

	get pid(): number {
		return this.#child.pid ?? 0;
	}

	output(): string {
		return this.#lines.join('\n');
	}

	waitForOutput(pattern: RegExp): Promise<string> {
		const hit = this.#lines.find((line) => pattern.test(line));
		if (hit) return Promise.resolve(hit);
		return bounded(
			`output matching ${pattern}`,
			new Promise((resolve) => this.#waiters.push({ pattern, resolve })),
		);
	}

	kill(signal: NodeJS.Signals): void {
		if (this.#running) this.#child.kill(signal);
	}

	/** The test's own stop: the exit is what the test expects, so past the bound it fails. */
	async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<Exit> {
		this.stoppedByTest = true;
		this.kill(signal);
		try {
			return await bounded(`the server on port ${this.port} to stop`, this.exited);
		} catch (err) {
			this.kill('SIGKILL');
			await this.exited;
			throw err;
		}
	}

	/**
	 * Stop it, as the harness does at the end of a route: SIGTERM, and a server still running when the
	 * bound has passed is killed. Its exit is the harness's own business, not the route's, so a slow
	 * exit is not a failure.
	 */
	async halt(): Promise<Exit> {
		this.kill('SIGTERM');
		try {
			return await bounded(`the server on port ${this.port} to stop`, this.exited);
		} catch {
			this.kill('SIGKILL');
			return await this.exited;
		}
	}
}

/** What one test (one route) has started: its servers, and its place among the tests at once. */
interface Started {
	servers: ServerProcess[];
	place: Promise<Slot> | null;
}
const started = new WeakMap<TestEnd, Started>();

/** Start the real server; `started: false` with its exit when it refuses to start. */
export async function launchServer(end: TestEnd, options: ServerOptions = {}): Promise<Launch> {
	let mine = started.get(end);
	if (!mine) {
		// A test's first server takes its place (measure.ts holds them all itself while it measures).
		const route: Started = { servers: [], place: process.env.INTEG_MEASURING ? null : enterSlot() };
		mine = route;
		started.set(end, route);
		end.after(() => endRoute(route));
	}
	await mine.place;
	const dataDir = options.dataDir ?? newDataDir();
	const env: Record<string, string> = {};
	const port = await claimPort();
	const wanted = {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		DATA_DIR: dataDir,
		PORT: String(port),
		WEB_DIST: BUILD,
		...options.env,
	};
	for (const [k, v] of Object.entries(wanted)) if (v !== undefined) env[k] = v;
	if (env.WEB_DIST === BUILD && !fs.existsSync(path.join(BUILD, 'index.html'))) {
		release(port);
		throw new Error(`integ: no web build in ${BUILD}; integ/run.ts builds it`);
	}
	const child = spawn(process.execPath, ['server/src/index.ts'], {
		cwd: APP,
		env,
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	const server = new ServerProcess(child, dataDir, port);
	mine.servers.push(server);
	const first = await bounded('the server to start', Promise.race([server.listening, server.exited]));
	return first === true ? { started: true, server } : { started: false, exit: first };
}

/** Start the real server, failing with its output if it does not start. */
export async function startServer(end: TestEnd, options: ServerOptions = {}): Promise<Server> {
	const launch = await launchServer(end, options);
	if (!launch.started) {
		throw new Error(`the server did not start (exit ${launch.exit.code}):\n${launch.exit.output}`);
	}
	return launch.server;
}

/**
 * The end of a route: a server that listened and is gone without the test's stop() is a failure;
 * every server still running is checked; then they are all stopped and the test's place given back.
 */
async function endRoute(route: Started): Promise<void> {
	const { servers } = route;
	const problems: string[] = [];
	for (const s of servers) {
		if (!s.running) {
			if (s.port && !s.stoppedByTest) {
				const exit = await s.exited;
				const how = exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code}`;
				problems.push(`port ${s.port}: the server ended by itself (${how}); its output:\n${exit.output}`);
			}
			continue;
		}
		// One that never listened (its start failed) has nothing to check.
		if (!s.port) continue;
		try {
			for (const p of await storeProblems(s)) {
				problems.push(`port ${s.port}: the database and the photo folder disagree: ${p}`);
			}
		} catch (err) {
			problems.push(`port ${s.port}: the check could not run: ${(err as Error).message}`);
		}
	}
	try {
		await Promise.all(servers.map((s) => s.halt()));
	} finally {
		if (route.place) await leaveSlot();
	}
	if (problems.length > 0) throw new Error(`at the end of the route:\n  ${problems.join('\n  ')}`);
}

// --------------------------------------------------------------------- requests

export interface Reply {
	status: number;
	headers: Headers;
	/** Parsed JSON when the reply says it is JSON, otherwise the text. */
	// biome-ignore lint/suspicious/noExplicitAny: whatever the route answers; the test asserts its shape
	body: any;
}

/**
 * A request to the server from the test itself, by 127.0.0.1. The bound covers the whole reply, its
 * body as well as its headers; past it the request is given up and the test fails, naming it.
 */
export async function request(server: Server, pathname: string, init: RequestInit = {}): Promise<Reply> {
	const giveUp = new AbortController();
	const signal = init.signal ? AbortSignal.any([init.signal, giveUp.signal]) : giveUp.signal;
	const whole = (async () => {
		const res = await fetch(server.url + pathname, { ...init, signal });
		return { res, text: await res.text() };
	})();
	try {
		const { res, text } = await bounded(`${init.method ?? 'GET'} ${pathname}`, whole);
		const json = (res.headers.get('content-type') ?? '').includes('json');
		return { status: res.status, headers: res.headers, body: json ? JSON.parse(text) : text };
	} catch (err) {
		giveUp.abort();
		throw err;
	}
}

export interface RawReply {
	status: number;
	/** Header names in lower case. */
	headers: Record<string, string>;
	body: Buffer;
	/** The whole reply as it came off the socket. */
	bytes: Buffer;
}

/**
 * Send `requestLine` (such as `GET /scans/../cards.db HTTP/1.1`) over a plain socket, exactly as
 * written: a normal client would resolve the dot segments first. `Host` and `Connection: close` are
 * added unless `headers` names them; a header given as `null` is left out.
 */
export function raw(
	server: Server,
	requestLine: string,
	options: { headers?: Record<string, string | null>; body?: string | Uint8Array } = {},
): Promise<RawReply> {
	const given = Object.fromEntries(
		Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
	);
	const headers = { host: `127.0.0.1:${server.port}`, connection: 'close', ...given };
	const head = Object.entries(headers)
		.filter((e): e is [string, string] => e[1] !== null)
		.map(([k, v]) => `${k}: ${v}\r\n`)
		.join('');
	return bounded(
		`raw ${requestLine}`,
		new Promise((resolve, reject) => {
			const chunks: Buffer[] = [];
			const socket = net.connect(server.port, '127.0.0.1', () => {
				socket.write(`${requestLine}\r\n${head}\r\n`);
				if (options.body !== undefined) socket.write(options.body);
			});
			socket.on('data', (d: Buffer) => chunks.push(d));
			socket.on('error', reject);
			socket.on('close', () => resolve(parseReply(Buffer.concat(chunks))));
		}),
	);
}

function parseReply(bytes: Buffer): RawReply {
	const end = bytes.indexOf('\r\n\r\n');
	const lines = bytes
		.subarray(0, end < 0 ? bytes.length : end)
		.toString('latin1')
		.split('\r\n');
	const headers: Record<string, string> = {};
	for (const line of lines.slice(1)) {
		const colon = line.indexOf(':');
		if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
	}
	let body = end < 0 ? Buffer.alloc(0) : bytes.subarray(end + 4);
	if (headers['transfer-encoding'] === 'chunked') {
		const parts: Buffer[] = [];
		for (let at = 0; ; ) {
			const eol = body.indexOf('\r\n', at);
			const size = Number.parseInt(body.subarray(at, eol).toString('latin1'), 16);
			if (!(size > 0)) break;
			parts.push(body.subarray(eol + 2, eol + 2 + size));
			at = eol + 2 + size + 2;
		}
		body = Buffer.concat(parts);
	}
	return { status: Number(lines[0]?.split(' ')[1]), headers, body, bytes };
}

// ------------------------------------------------------------- library and setup

export async function library(server: Server): Promise<CardEntry[]> {
	const reply = await request(server, '/api/library');
	if (reply.status !== 200) throw new Error(`GET /api/library answered ${reply.status}`);
	return reply.body.cards;
}

/** Setup: add a scanned card through the app, with a photo. Fails unless the server answers 201. */
export async function addCard(
	server: Server,
	scryfallId: string,
	options: { foil?: boolean; photo?: string; cardId?: string } = {},
): Promise<AddCardResponse> {
	const query = `card_id=${options.cardId ?? randomUUID()}&scryfall_id=${scryfallId}&foil=${options.foil ? 1 : 0}`;
	const reply = await request(server, `/api/cards?${query}`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: fs.readFileSync(photo(options.photo ?? 'single-m11-146.jpg')),
	});
	if (reply.status !== 201) throw new Error(`setup: adding ${scryfallId} answered ${reply.status}`);
	return reply.body;
}

/** Setup: import a Moxfield CSV through the app. Fails unless the server answers 200. */
export async function importCards(
	server: Server,
	csv: string,
	mode: ImportMode = 'set',
): Promise<ImportResponse> {
	const reply = await request(server, `/api/import?mode=${mode}`, {
		method: 'POST',
		headers: { 'content-type': 'text/csv' },
		body: csv,
	});
	if (reply.status !== 200) throw new Error(`setup: the import answered ${reply.status}`);
	return reply.body;
}

// ---------------------------------------------------------- what is stored

/** A row of `cards.db`, as stored. */
export interface Row {
	card_id: string;
	scryfall_id: string | null;
	name: string;
	set_code: string | null;
	collector_number: string | null;
	foil: number;
	count: number;
	created_at: string;
	updated_at: string;
}

/** Every row of the server's database, read from the file (not through the app), by card id. */
export function rows(server: Server): Row[] {
	const file = path.join(server.dataDir, 'cards.db');
	if (!fs.existsSync(file)) return [];
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		return db
			.prepare('SELECT * FROM cards ORDER BY card_id')
			.all()
			.map((r) => ({ ...r })) as unknown as Row[];
	} finally {
		db.close();
	}
}

/** The names of the files in the server's photo folder. */
export function photos(server: Server): string[] {
	const dir = path.join(server.dataDir, 'scans');
	return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

/** What the server has stored: its rows and a digest of each photo. Equal snapshots: nothing stored. */
export function snapshot(server: Server): { rows: Row[]; photos: Record<string, string> } {
	const dir = path.join(server.dataDir, 'scans');
	const digest = (name: string) =>
		createHash('sha256')
			.update(fs.readFileSync(path.join(dir, name)))
			.digest('hex');
	return { rows: rows(server), photos: Object.fromEntries(photos(server).map((n) => [n, digest(n)])) };
}

/**
 * The comparison run after every route (Phase 6, Components, section 2): one row per printing +
 * foil; a photo file for each card that claims one and no others; name, set and number matching
 * the printing id. The claim is the server's `has_photo`. A row whose printing the index does not
 * hold, or that has none (a database from before the rule), has nothing to match.
 */
export async function storeProblems(server: Server): Promise<string[]> {
	const problems: string[] = [];
	const stored = rows(server);
	const files = photos(server);
	const listed = await library(server);

	const holders = new Map<string, string>();
	for (const r of stored) {
		if (r.scryfall_id === null) continue;
		const key = `${r.scryfall_id} foil=${r.foil}`;
		const other = holders.get(key);
		if (other) problems.push(`cards ${other} and ${r.card_id} both hold ${key}`);
		else holders.set(key, r.card_id);
	}

	// Every row exactly once: the two lists of ids are the same once sorted.
	const ids = stored.map((r) => r.card_id).sort();
	const listedIds = listed.map((c) => c.card_id);
	if (JSON.stringify([...listedIds].sort()) !== JSON.stringify(ids)) {
		problems.push(`/api/library lists [${listedIds.join(', ')}]; the database holds [${ids.join(', ')}]`);
	}

	const claims = new Set(listed.filter((c) => c.has_photo).map((c) => c.card_id));
	for (const id of claims)
		if (!files.includes(`${id}.jpg`)) problems.push(`card ${id} claims a photo; there is none`);
	for (const f of files)
		if (!claims.has(f.replace(/\.jpg$/, ''))) problems.push(`scans/${f} is no card's photo`);

	const index = await indexOf(server.dataDir);
	for (const r of stored) {
		const printing = r.scryfall_id === null ? [] : (index.byId.get(r.scryfall_id) ?? []);
		const same = (p: Printing) =>
			p.name === r.name && p.set_code === r.set_code && p.collector_number === r.collector_number;
		if (printing.length > 0 && !printing.some(same)) {
			const label = printing.map((p) => `"${p.name}" ${p.set_code} ${p.collector_number}`).join(' or ');
			problems.push(
				`card ${r.card_id} is "${r.name}" ${r.set_code} ${r.collector_number}; its printing is ${label}`,
			);
		}
	}
	return problems;
}

/** The comparison, as an assertion, for a test that wants it in the middle of a route. */
export async function assertStoreConsistent(server: Server): Promise<void> {
	const problems = await storeProblems(server);
	if (problems.length > 0)
		throw new Error(`the database and the photo folder disagree:\n  ${problems.join('\n  ')}`);
}

// ------------------------------------------------------------------- the index

/** A row of `card_metadata.parquet`, read by the harness itself, not through the app. */
export interface Printing {
	scryfall_id: string;
	name: string;
	set_code: string;
	collector_number: string;
	lang: string | null;
	artist: string | null;
	type_line: string | null;
	rarity: string | null;
	set_name: string | null;
	colors: string | null;
	mana_value: number | null;
	released_at: string | null;
	/**
	 * The printing's face names, front first, when its rows carry two or more names (a two-faced card); null
	 * for a printing of one name. Not a column: worked out by `readIndex` from the index's rows.
	 */
	face_names: string[] | null;
}

export interface Index {
	rows: Printing[];
	/** Every row of a printing: a two-faced card has one per face, a renumbered one one per number. */
	byId: Map<string, Printing[]>;
}

const indexes = new Map<string, Promise<Index>>();

/** The index metadata a data directory holds (default: the real one under DATA_DIR). */
export function indexOf(dataDir?: string): Promise<Index> {
	const file = fs.realpathSync(path.join(dataDir ?? data(), 'index', 'card_metadata.parquet'));
	let index = indexes.get(file);
	if (!index) {
		index = readIndex(file);
		indexes.set(file, index);
	}
	return index;
}

async function readIndex(file: string): Promise<Index> {
	const buffer = await asyncBufferFromFile(file);
	const available = new Set(
		parquetSchema(await parquetMetadataAsync(buffer)).children.map((c) => c.element.name),
	);
	// The file's own column names; an older file names three of them differently (Phase 5, metadata.ts).
	const columns: Record<Exclude<keyof Printing, 'face_names'>, string | undefined> = {
		scryfall_id: available.has('scryfall_id') ? 'scryfall_id' : 'id',
		name: 'name',
		set_code: available.has('set_code') ? 'set_code' : 'set',
		collector_number: 'collector_number',
		lang: 'lang',
		artist: 'artist',
		type_line: 'type_line',
		rarity: 'rarity',
		set_name: 'set_name',
		colors: 'colors',
		mana_value: available.has('mana_value') ? 'mana_value' : 'cmc',
		released_at: 'released_at',
	};
	const present = Object.values(columns).filter((c): c is string => c !== undefined && available.has(c));
	const objects = await parquetReadObjects({ file: buffer, columns: present });
	const rowsOut = objects.map((o) => {
		const p = {} as Record<string, unknown>;
		for (const [key, col] of Object.entries(columns)) {
			const v = col && available.has(col) ? o[col] : null;
			p[key] = v === undefined ? null : typeof v === 'bigint' ? Number(v) : v;
		}
		return p as unknown as Printing;
	});
	const byId = new Map<string, Printing[]>();
	for (const p of rowsOut) {
		const list = byId.get(p.scryfall_id);
		if (list) list.push(p);
		else byId.set(p.scryfall_id, [p]);
	}
	// Every distinct name a printing's rows carry, in the index's order: two or more for a two-faced card; one
	// for a card of one face, a split card held as one row or a renumbered printing, which has no face names.
	for (const list of byId.values()) {
		const names = [...new Set(list.map((p) => p.name))];
		for (const p of list) p.face_names = names.length > 1 ? names : null;
	}
	return { rows: rowsOut, byId };
}

/** The printing with this set code and collector number in the real index (its English one if several). */
export async function printing(setCode: string, collectorNumber: string): Promise<Printing> {
	const { rows: all } = await indexOf();
	const matches = all.filter(
		(p) =>
			p.set_code === setCode.toLowerCase() &&
			p.collector_number.toLowerCase() === collectorNumber.toLowerCase(),
	);
	const found = matches.find((p) => p.lang === 'en') ?? matches[0];
	if (!found) throw new Error(`integ: the index holds no ${setCode} ${collectorNumber}`);
	return found;
}

// --------------------------------------------------------------- generated index

/**
 * A small index generated by the training environment from rows of the real one (`metadata.py`):
 * `card_index.faiss` with those rows' vectors and `card_metadata.parquet` with their metadata,
 * columns renamed or dropped as asked. Returns the folder holding the two files.
 */
export async function generatedIndex(options: {
	/** Set code + collector number of every printing to keep, such as `m11 146`; each keeps all its rows. */
	printings: string[];
	rename?: Record<string, string>;
	drop?: string[];
}): Promise<string> {
	fs.mkdirSync(RUNS, { recursive: true });
	const out = fs.mkdtempSync(path.join(RUNS, 'index-'));
	const args = [
		path.join(import.meta.dirname, 'metadata.py'),
		'--source',
		path.join(data(), 'index'),
		'--out',
		out,
	];
	for (const p of options.printings) args.push('--printing', p);
	for (const [from, to] of Object.entries(options.rename ?? {})) args.push('--rename', `${from}=${to}`);
	for (const col of options.drop ?? []) args.push('--drop', col);
	// Not bounded: a script of the training environment's own, which ends or fails, and no wait on the app.
	await promisify(execFile)(PYTHON[0]!, [...PYTHON.slice(1), ...args]);
	return out;
}
