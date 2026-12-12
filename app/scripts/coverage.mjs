// Coverage floor for the unit tests. No percentage is typed in: the floor is each source file's
// count of uncovered lines, branches and functions on the last accepted run, kept in
// baselines/coverage.json. A file whose count rises fails; `--update` accepts the current counts.
//
//   pnpm coverage             run the tests and compare with the baseline (part of `make check`)
//   pnpm coverage --update    run the tests and write the baseline
//
// Counts are compared, not percentages: deleting tested code lowers a percentage while leaving
// nothing untested. No dependencies beyond Node 26 (its test runner writes the lcov report).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url));
const BASELINE = join(APP, 'baselines', 'coverage.json');
const TESTS = ['server/test/**/*.test.ts', 'web/test/**/*.test.ts'];
/** Source files only: a test helper is not what is being measured. */
const SOURCE = /^(server\/src|web\/src|shared)\//;
const KINDS = ['lines', 'branches', 'functions'];

/**
 * Run every unit test under Node's coverage and return its lcov report. The usual test output
 * is printed as well, so this run can stand in for `pnpm test` in `make check`.
 */
function runTests() {
	const dir = mkdtempSync(join(tmpdir(), 'coverage-'));
	const report = join(dir, 'lcov.info');
	try {
		const run = spawnSync(
			process.execPath,
			[
				'--test',
				'--experimental-test-coverage',
				'--test-reporter=spec',
				'--test-reporter-destination=stdout',
				'--test-reporter=lcov',
				`--test-reporter-destination=${report}`,
				...TESTS,
			],
			{ cwd: APP, stdio: 'inherit' },
		);
		if (run.status !== 0) {
			console.error('coverage: not compared, because the tests fail');
			process.exit(1);
		}
		return readFileSync(report, 'utf8');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/**
 * Uncovered lines, branches and functions per source file. A file a test loads more than once
 * has one record per load. A line or a function is covered when any load ran it. Branches are
 * numbered afresh in each load and cannot be matched across loads, so the count is that of the
 * load that left the fewest uncovered.
 */
function uncovered(lcov) {
	const files = new Map();
	const hit = (map, key, hits) => map.set(key, (map.get(key) ?? 0) + (Number(hits) || 0));
	const untouched = (map) => [...map.values()].filter((hits) => hits === 0).length;
	let file = null;
	let branchesFound = 0;
	for (const line of lcov.split('\n')) {
		const colon = line.indexOf(':');
		const key = line.slice(0, colon);
		const value = line.slice(colon + 1);
		if (key === 'SF') {
			file = null;
			if (!SOURCE.test(value)) continue;
			if (!files.has(value)) files.set(value, { lines: new Map(), functions: new Map(), branches: Infinity });
			file = files.get(value);
		} else if (!file) {
		} else if (key === 'DA') {
			const [number, hits] = value.split(',');
			hit(file.lines, number, hits);
		} else if (key === 'FN') {
			hit(file.functions, value.slice(value.indexOf(',') + 1), 0);
		} else if (key === 'FNDA') {
			hit(file.functions, value.slice(value.indexOf(',') + 1), value.slice(0, value.indexOf(',')));
		} else if (key === 'BRF') {
			branchesFound = Number(value);
		} else if (key === 'BRH') {
			file.branches = Math.min(file.branches, branchesFound - Number(value));
		}
	}
	const counts = {};
	for (const name of [...files.keys()].sort()) {
		const { lines, functions, branches } = files.get(name);
		counts[name] = { lines: untouched(lines), branches, functions: untouched(functions) };
	}
	return counts;
}

const now = uncovered(runTests());

if (process.argv.includes('--update')) {
	writeFileSync(BASELINE, `${JSON.stringify(now, null, '\t')}\n`);
	console.log(`coverage: baseline written for ${Object.keys(now).length} files`);
	process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
const worse = [];
const better = [];
for (const [name, counts] of Object.entries(now)) {
	const before = baseline[name];
	if (!before) {
		worse.push(`${name}: not in the baseline`);
		continue;
	}
	for (const kind of KINDS) {
		if (counts[kind] > before[kind])
			worse.push(`${name}: uncovered ${kind} ${before[kind]} -> ${counts[kind]}`);
		if (counts[kind] < before[kind])
			better.push(`${name}: uncovered ${kind} ${before[kind]} -> ${counts[kind]}`);
	}
}
// A file that is still there but that no test loads any more has lost all its coverage.
for (const name of Object.keys(baseline)) {
	if (!(name in now) && existsSync(join(APP, name))) worse.push(`${name}: no test loads it any more`);
}

for (const line of better) console.log(`coverage: better  ${line}`);
for (const line of worse) console.error(`coverage: worse   ${line}`);
if (worse.length > 0) {
	console.error(
		'coverage: below the baseline. Add the tests, or accept the change with `pnpm coverage --update`.',
	);
	process.exit(1);
}
const hint = better.length > 0 ? '; move the baseline up with `pnpm coverage --update`' : '';
console.log(`coverage: ${Object.keys(now).length} files at or above the baseline${hint}`);
