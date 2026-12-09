/**
 * The check of Phase 6, Components, section 2: every route the maps give a test of its own is named
 * by a test that runs, an interface route's at every viewport its map entry lists; every test names
 * a route on a map; a route covered by another test names one that exists. A test names its route by
 * the first word of its title: `test('2a.cards.add.new-printing: ...')`, and a 2b test its viewport
 * after it: `test(`2b.sheets.Sort.open at ${vp}: ...`)`. What the maps say is to be done with a route
 * is its `test` field (README.md, "The route maps and the check").
 *
 * The 2a titles are read from the files; the 2b titles from Playwright's own list of the tests
 * (`playwright test --list`), which knows every title a loop makes and which tests are skipped by
 * name. A skip written any other way is refused, by file and line, since the files cannot say what it
 * skips. Run by run.ts, the check is also given the run's record: for the files the run ran, a test
 * counts only if it ran (it was not skipped, by any means).
 *
 *   node integ/harness/check.ts      prints the problems, or nothing, then a summary; exit 1 on a problem
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { titleViewport, VIEWPORT_NAMES, type Viewport } from './config.ts';

const INTEG = path.join(import.meta.dirname, '..');
/** `covered` by a unit test names its file from here, such as `server/test/http-limits.test.ts`. */
const APP_DIR = path.join(INTEG, '..');

/** A route's `test` field. `at`: for an interface route to test, the viewports its action exists at. */
export type Plan =
	| { plan: 'test'; at?: Viewport[] }
	| { plan: 'covered'; by: string; title?: string }
	| { plan: 'left'; why?: string };

interface Route {
	id: string;
	layer: '2a' | '2b';
	test?: Plan;
}

/** A test as the check sees it: where it is, its own title, and whether it runs (not skipped). */
interface Found {
	file: string;
	title: string;
	runs: boolean;
}

/** What a run ran (run.ts): the files it was given, and every test of them it ran or skipped. */
export interface Ran {
	files: Set<string>;
	tests: { file: string; title: string; ran: boolean }[];
}

/**
 * `test(` and `test.skip(` and the like, with a quoted title, but not `t.test(` (a subtest) or
 * `x.test(`. The word after the dot is kept: `skip` never runs.
 */
const TEST_CALL = /(?<![\w.$])test(?:\.(skip|only|todo|fixme|fail))?\(\s*(['"`])((?:\\.|(?!\2)[^\\])*)\2/gs;
/** A route id at the start of a title, ended by a space, a colon or the end. */
const ROUTE_ID = /^(2[ab](?:\.[A-Za-z0-9-]+)+)(?=[\s:]|$)/;
/** Any `<something>.skip(` or `.fixme(`, with what it is called on and the first character after it. */
const SKIP_CALL = /(?<![\w$.])([\w$]+(?:\(\))?(?:\.[\w$]+(?:\(\))?)*)\.(skip|fixme)\s*\(\s*(\S)/g;
/** A suite given a skip option: `describe('...', { skip: true }, ...)`. */
const SKIPPED_SUITE =
	/(?<![\w.$])(describe|suite)\s*\(\s*(['"`])(?:\\.|(?!\2)[^\\])*\2\s*,\s*\{[^{}]*\bskip\b/g;

/** The tests of a `node:test` file, read from its source (a template's `${...}` left in place). */
function nodeTests(file: string, shown: string): Found[] {
	const text = fs.readFileSync(file, 'utf8');
	return [...text.matchAll(TEST_CALL)].map((m) => ({
		file: shown,
		title: m[3]!,
		// `test.skip(`, or a `{ skip }` option after the title.
		runs: m[1] !== 'skip' && !/^\s*,\s*\{[^{}]*\bskip\b/.test(text.slice(m.index + m[0].length)),
	}));
}

/**
 * The skips in a test file that its source cannot say the effect of: in 2a anything but `test.skip('`
 * and a test's `{ skip }` option (so `t.skip()`, `describe.skip(`); in 2b anything but
 * `test.skip('`, `test.fixme('` and `test.describe.skip(` / `.fixme(`, which Playwright's list
 * knows (so `test.skip(condition)` and `testInfo.skip()` inside a test).
 */
function unreadableSkips(file: string, shown: string, layer: '2a' | '2b'): string[] {
	const text = fs.readFileSync(file, 'utf8');
	const line = (index: number) => text.slice(0, index).split('\n').length;
	const out: string[] = [];
	for (const m of text.matchAll(SKIP_CALL)) {
		const on = m[1]!;
		const quoted = `'"\``.includes(m[3]!);
		const readable =
			layer === '2a'
				? on === 'test' && m[2] === 'skip' && quoted
				: on === 'test.describe' || (on === 'test' && quoted);
		if (!readable) out.push(`${shown}:${line(m.index)}: \`${on}.${m[2]}(\``);
	}
	if (layer === '2a')
		for (const m of text.matchAll(SKIPPED_SUITE))
			out.push(`${shown}:${line(m.index)}: \`${m[1]}(...{ skip })\``);
	const how =
		layer === '2a'
			? "`test.skip('<title>', ...)` or a test's own `{ skip }` option"
			: "`test.skip('<title>', ...)`";
	return out.map(
		(at) => `${at} skips in a way the check cannot read from the file; skip a test by ${how}, or take it out`,
	);
}

/** The files of `dir` (from integ/) ending in `suffix`, as `dir/rel`. */
function testFiles(dir: string, suffix: string): string[] {
	const root = path.join(INTEG, dir);
	if (!fs.existsSync(root)) return [];
	return (fs.readdirSync(root, { recursive: true }) as string[])
		.filter((rel) => rel.endsWith(suffix))
		.sort()
		.map((rel) => `${dir}/${rel}`);
}

type Suite = {
	specs?: { file: string; title: string; tests: { expectedStatus: string; status?: string }[] }[];
	suites?: Suite[];
};

/** Every spec of a Playwright JSON report, with its file from integ/. */
function specs(report: {
	suites: Suite[];
}): { file: string; title: string; tests: { expectedStatus: string; status?: string }[] }[] {
	const out: ReturnType<typeof specs> = [];
	const walk = (suite: Suite) => {
		for (const spec of suite.specs ?? []) out.push({ ...spec, file: `web/${spec.file}` });
		for (const child of suite.suites ?? []) walk(child);
	};
	for (const suite of report.suites) walk(suite);
	return out;
}

/** The 2b tests, as Playwright lists them; a test that is skipped or a fixme does not run. */
function webTests(problems: string[]): Found[] {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'integ-check-'));
	try {
		const list = spawnSync(
			process.execPath,
			[createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test', '--list', '--reporter=json'],
			{
				cwd: INTEG,
				env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(out, 'list.json') },
				encoding: 'utf8',
			},
		);
		const file = path.join(out, 'list.json');
		const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
		if (list.status !== 0 || !report || report.errors.length > 0) {
			const why = report?.errors.map((e: { message: string }) => e.message).join('\n') || list.stderr;
			problems.push(`web/: Playwright could not list the tests:\n${why.trim()}`);
			return [];
		}
		return specs(report).map((spec) => ({
			file: spec.file,
			title: spec.title,
			runs: spec.tests.some((t) => t.expectedStatus !== 'skipped'),
		}));
	} finally {
		fs.rmSync(out, { recursive: true, force: true });
	}
}

/**
 * A run's record: layer 2a's as `harness/ran.ts` writes it (a JSON line per test), layer 2b's
 * Playwright's JSON report. `files` are the test files the run was given, from integ/.
 */
export function readRun(files: string[], nodeRecord: string, webRecord: string): Ran {
	const tests: Ran['tests'] = [];
	if (fs.existsSync(nodeRecord)) {
		for (const line of fs.readFileSync(nodeRecord, 'utf8').split('\n').filter(Boolean)) {
			const t = JSON.parse(line) as { file: string; name: string; skip?: unknown };
			tests.push({ file: path.relative(INTEG, t.file), title: t.name, ran: !t.skip });
		}
	}
	if (fs.existsSync(webRecord)) {
		for (const spec of specs(JSON.parse(fs.readFileSync(webRecord, 'utf8')))) {
			tests.push({ file: spec.file, title: spec.title, ran: spec.tests.some((t) => t.status !== 'skipped') });
		}
	}
	return { files: new Set(files), tests };
}

/** A title as read from a file matched against one a run gives: a template's `${...}` is anything. */
function sameTitle(read: string, ran: string): boolean {
	const parts = read
		.split(/\$\{[^}]*\}/)
		.map((p) => p.replace(/\\(.)/gs, '$1').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	return new RegExp(`^${parts.join('.*')}$`, 's').test(ran);
}

/** A 2b route's `test.at`, or what is wrong with it. */
function atOf(test: { at?: unknown }): Viewport[] | string {
	const { at } = test;
	if (at === undefined) return 'has no `test.at`, the viewports its action exists at';
	if (!Array.isArray(at) || at.some((vp) => typeof vp !== 'string')) {
		return `has \`test.at\` ${JSON.stringify(at)}, which is not a list of viewport names`;
	}
	if (at.length === 0) return 'has an empty `test.at`';
	const unknown = at.filter((vp) => !(VIEWPORT_NAMES as readonly string[]).includes(vp));
	if (unknown.length)
		return `has \`test.at\` naming no viewport ${unknown.join(', ')} (${VIEWPORT_NAMES.join(', ')})`;
	const twice = at.filter((vp, i) => at.indexOf(vp) !== i);
	if (twice.length) return `has \`test.at\` naming ${twice.join(', ')} twice`;
	return at as Viewport[];
}

export function check(ran?: Ran): { problems: string[]; summary: string } {
	const problems: string[] = [];
	const routes = new Map<string, Route & { map: string }>();
	const routesDir = path.join(INTEG, 'routes');
	const missing: Record<string, string[]> = {};
	const maps: [string, Route[]][] = [];
	for (const file of fs
		.readdirSync(routesDir)
		.filter((f) => f.endsWith('.json'))
		.sort()) {
		try {
			maps.push([file, JSON.parse(fs.readFileSync(path.join(routesDir, file), 'utf8'))]);
		} catch (err) {
			problems.push(`routes/${file}: not valid JSON: ${(err as Error).message}`);
		}
	}
	// A map that cannot be read leaves nothing to check the tests against.
	if (problems.length > 0) return { problems, summary: `${problems.length} route maps could not be read` };
	for (const [file, list] of maps) {
		for (const r of list) {
			routes.set(r.id, { ...r, map: file });
			if (!r.test) missing[file] = [...(missing[file] ?? []), r.id];
		}
	}
	for (const [file, ids] of Object.entries(missing)) {
		problems.push(`routes/${file}: ${ids.length} without a \`test\` field: ${ids.join(', ')}`);
	}

	const server = testFiles('server', '.test.ts');
	const web = testFiles('web', '.spec.ts');
	for (const f of server) problems.push(...unreadableSkips(path.join(INTEG, f), f, '2a'));
	for (const f of web) problems.push(...unreadableSkips(path.join(INTEG, f), f, '2b'));
	const found: (Found & { layer: '2a' | '2b' })[] = [
		...server.flatMap((f) => nodeTests(path.join(INTEG, f), f)).map((t) => ({ ...t, layer: '2a' as const })),
		...webTests(problems).map((t) => ({ ...t, layer: '2b' as const })),
	];
	// For a file the run ran, a test counts only if the run ran it.
	let fromRun = 0;
	for (const t of ran ? found : []) {
		if (!ran!.files.has(t.file)) continue;
		fromRun++;
		const matches = (r: Ran['tests'][number]) =>
			r.file === t.file && (t.layer === '2b' ? r.title === t.title : sameTitle(t.title, r.title));
		t.runs &&= ran!.tests.some((r) => r.ran && matches(r));
	}

	/** Route id -> the tests that name it and run. */
	const tested = new Map<string, Found[]>();
	for (const t of found) {
		const id = ROUTE_ID.exec(t.title)?.[1];
		const route = id ? routes.get(id) : undefined;
		if (!id) problems.push(`${t.file}: "${t.title}" does not begin with a route id`);
		else if (!route) problems.push(`${t.file}: "${t.title}" names ${id}, which is on no map`);
		else if (route.layer !== t.layer) {
			problems.push(`${t.file}: "${t.title}" is in layer ${t.layer}; ${id} is ${route.layer}`);
		} else if (t.layer === '2b' && !titleViewport(t.title)) {
			problems.push(`${t.file}: "${t.title}" names no viewport ("${id} at <viewport>: ...")`);
		} else if (t.runs) tested.set(id, [...(tested.get(id) ?? []), t]);
	}

	const counts = { test: 0, covered: 0, left: 0 };
	/** Map -> how many of its 2b routes to test have no `test.at` and no test yet. */
	const noAtYet: Record<string, number> = {};
	for (const r of routes.values()) {
		if (!r.test) continue;
		if (typeof r.test !== 'object') {
			problems.push(`${r.id}: unknown plan ${JSON.stringify(r.test)}`);
			continue;
		}
		const has = tested.get(r.id);
		const plan = r.test.plan;
		if ('at' in r.test && (r.layer !== '2b' || plan !== 'test')) {
			problems.push(
				`${r.id} has a \`test.at\`, which only a 2b route to test has (this one is ${r.layer}, ${plan})`,
			);
		}
		if (plan === 'test') {
			counts.test++;
			if (!has) problems.push(`${r.id} is to have a test of its own; no test that runs names it`);
			if (r.layer !== '2b') continue;
			const at = atOf(r.test);
			if (typeof at === 'string') {
				if (!has && r.test.at === undefined) noAtYet[r.map] = (noAtYet[r.map] ?? 0) + 1;
				else problems.push(`${r.id} ${at}${has ? `; it is tested by ${has[0]!.file}` : ''}`);
				continue;
			}
			if (!has) continue;
			const seen = has.map((t) => titleViewport(t.title)!);
			const absent = at.filter((vp) => !seen.includes(vp));
			const extra = [...new Set(seen)].filter((vp) => !at.includes(vp));
			const twice = [...new Set(seen.filter((vp, i) => seen.indexOf(vp) !== i))];
			if (absent.length)
				problems.push(`${r.id} is to be tested at ${absent.join(', ')}; no test runs it there`);
			if (extra.length)
				problems.push(`${r.id} is tested at ${extra.join(', ')}, which its map entry does not list`);
			if (twice.length)
				problems.push(`${r.id} has more than one test at ${twice.join(', ')}; one test per viewport`);
		} else if (plan === 'covered') {
			counts.covered++;
			const { by, title } = r.test;
			if (has) problems.push(`${r.id} is covered by ${by}, yet ${has[0]!.file} tests it`);
			if (typeof by !== 'string' || by.trim() === '') {
				problems.push(`${r.id} is covered, but its \`by\` names nothing`);
			} else if (routes.has(by)) {
				if (routes.get(by)!.test?.plan !== 'test' || !tested.has(by)) {
					problems.push(`${r.id} is covered by ${by}, which has no test of its own`);
				}
			} else {
				const file = path.join(APP_DIR, by);
				if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
					problems.push(`${r.id} is covered by ${by}, which is neither a route on a map nor a file`);
				} else if (typeof title !== 'string' || title.trim() === '') {
					problems.push(`${r.id} is covered by the file ${by}, but its \`title\` names no test in it`);
				} else if (!nodeTests(file, by).some((t) => t.runs && t.title === title)) {
					problems.push(`${r.id} is covered by "${title}" in ${by}; that file has no such test that runs`);
				}
			}
		} else if (plan === 'left') {
			counts.left++;
			if (has) problems.push(`${r.id} is left on the map, yet ${has[0]!.file} tests it`);
		} else {
			problems.push(`${r.id}: unknown plan ${JSON.stringify(r.test)}`);
		}
	}
	for (const [file, n] of Object.entries(noAtYet)) {
		problems.push(
			`routes/${file}: ${n} interface routes to test, not yet tested, without \`test.at\` (the writer of a route's test adds it)`,
		);
	}
	const how = ran
		? `${fromRun} of the tests in the files this run ran, counted only if they ran`
		: 'read from the files; a run (run.ts) counts only the tests that ran';
	const summary = `${routes.size} routes (to test: ${counts.test}, covered: ${counts.covered}, left: ${counts.left}); ${found.length} tests naming ${tested.size} routes (${how})`;
	return { problems, summary };
}

if (import.meta.main) {
	const { problems, summary } = check();
	for (const p of problems) console.error(`check: ${p}`);
	console.log(`check: ${summary}`);
	// Not process.exit(): that can cut off what is still being written to a pipe.
	process.exitCode = problems.length > 0 ? 1 : 0;
}
