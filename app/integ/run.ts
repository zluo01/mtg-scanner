/**
 * The integration tests of Phase 6, category 2, run by `make integ`: the build and the photos,
 * layer 2a on `node --test`, layer 2b on Playwright, then the check of the maps against the tests.
 * A build or photos that fail end the run there. After them every step runs even when one before it
 * failed; the exit code is 1 if any of them failed.
 *
 *   node integ/run.ts                                  everything
 *   node integ/run.ts server/a.test.ts web/b.spec.ts   only these files (paths from integ/)
 *
 * A run cut off by SIGTERM, SIGINT or SIGHUP while a layer runs takes that layer with it, and every
 * server the layer started, then ends by the same signal. A signal that comes during the build or the
 * photos is acted on only when they end, and one that comes during the check not at all (README,
 * "Running"). A process of a run that loads the harness ends by itself when its run.ts is gone,
 * however it went (config.ts).
 */
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { check, readRun } from './harness/check.ts';
import { jobs, RUN, RUNNER_SOCKET, WAIT_MS } from './harness/config.ts';
import { prepare } from './harness/prepare.ts';

const here = import.meta.dirname;
const asked = process.argv.slice(2);

function files(dir: string, suffix: string): string[] {
	if (asked.length > 0) return asked.filter((f) => f.startsWith(`${dir}/`)).map((f) => path.join(here, f));
	const root = path.join(here, dir);
	if (!fs.existsSync(root)) return [];
	return (fs.readdirSync(root, { recursive: true }) as string[])
		.filter((f) => f.endsWith(suffix))
		.sort()
		.map((f) => path.join(root, f));
}

// Every process of a layer that loads the harness (node --test and its test processes, the Playwright
// CLI and its workers) holds a connection to this socket while it lives (config.ts). When the run is
// cut off, each is told to end; ending, it kills the servers and browsers it started.
const members = new Set<net.Socket>();
let emptied = () => {};
/** The signal that cut the run off. */
let cut: NodeJS.Signals | undefined;
net
	.createServer((member) => {
		members.add(member);
		member.on('error', () => {});
		member.on('close', () => {
			members.delete(member);
			if (members.size === 0) emptied();
		});
		if (cut) member.end('end');
	})
	.listen(RUNNER_SOCKET + process.pid)
	.unref();

/** The layer running now. It leads a process group of its own, which every process it starts joins. */
let layer: ChildProcess | undefined;

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
	process.on(signal, async () => {
		if (cut) return;
		cut = signal;
		const group = layer?.pid;
		if (group) {
			console.error(`integ: ${signal}: ending the layer (process group ${group}) and its servers`);
			const gone = new Promise<void>((resolve) => {
				emptied = resolve;
				if (members.size === 0) resolve();
			});
			const kill = (s: NodeJS.Signals) => {
				try {
					process.kill(-group, s);
				} catch {
					// the group is gone
				}
			};
			kill(signal);
			for (const member of members) member.end('end');
			// What is left of the group once every member has gone, or once the bound has passed: a
			// server whose test process ended by the signal and which has not, killed.
			await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, WAIT_MS).unref())]);
			kill('SIGKILL');
		}
		process.removeAllListeners(signal);
		process.kill(process.pid, signal);
	});
}

function run(label: string, args: string[], env: Record<string, string> = {}): Promise<boolean> {
	const t0 = performance.now();
	const child = spawn(process.execPath, args, {
		cwd: here,
		stdio: 'inherit',
		detached: true,
		// This run's own folder, for every process of the run (config.ts), and this process, which they
		// watch.
		env: { ...process.env, INTEG_RUN: RUN, INTEG_RUNNER: String(process.pid), ...env },
	});
	layer = child;
	return new Promise((resolve) =>
		child.on('exit', (code) => {
			if (cut) return;
			console.log(
				`integ: ${label} ${code === 0 ? 'passed' : 'failed'} (${((performance.now() - t0) / 1000).toFixed(1)} s)`,
			);
			resolve(code === 0);
		}),
	);
}

prepare();
const n = String(jobs());
const results: boolean[] = [];
// What each layer ran, for the check: a test that was skipped, by any means, does not count.
const nodeRecord = path.join(RUN, 'ran-2a.jsonl');
const webRecord = path.join(RUN, 'ran-2b.json');

const server = files('server', '.test.ts');
if (server.length > 0 && !cut) {
	const reporters = [
		'--test-reporter=spec',
		'--test-reporter-destination=stdout',
		`--test-reporter=${path.join(here, 'harness/ran.ts')}`,
		`--test-reporter-destination=${nodeRecord}`,
	];
	results.push(
		await run(`layer 2a, ${server.length} files`, [
			'--test',
			`--test-concurrency=${n}`,
			...reporters,
			...server,
		]),
	);
}

const web = files('web', '.spec.ts');
if (web.length > 0 && !cut) {
	const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
	results.push(
		await run(
			`layer 2b, ${web.length} files`,
			[cli, 'test', '-c', 'playwright.config.ts', '--reporter=list,json', ...web],
			{
				INTEG_WORKERS: n,
				PLAYWRIGHT_JSON_OUTPUT_NAME: webRecord,
			},
		),
	);
}

const ran = readRun(
	[...server, ...web].map((f) => path.relative(here, f)),
	nodeRecord,
	webRecord,
);
const { problems, summary } = check(ran);
for (const p of problems) console.error(`check: ${p}`);
console.log(`check: ${summary}`);
results.push(problems.length === 0);

// Not process.exit(): that can cut off what is still being written to a pipe.
process.exitCode = results.every(Boolean) ? 0 : 1;
