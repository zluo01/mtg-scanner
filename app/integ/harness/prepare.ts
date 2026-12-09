/**
 * What a run needs before its first test: a folder of its own in the scratch folder (with an empty
 * folder for the tests' data directories), the web app built from APP into it (never into
 * app/dist), and the test photos generated from the committed list of scenes (Phase 6,
 * Configuration; open decision 5). The folders of runs that have ended are removed; those of runs
 * still going are left alone.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP, BUILD, PHOTOS, PYTHON, RUN, RUNS, SCRATCH, TRAINING } from './config.ts';

/** The Python runs write no bytecode beside the training scripts. */
const PYTHON_ENV = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === 'EPERM';
	}
}

/**
 * Remove a tree, first giving back any permission a test took away from its folders. Links (to the
 * real index and models) are removed, never followed. Another run starting at the same moment may be
 * removing the same ended run's folder: what it has removed already is not a failure.
 */
function removeTree(dir: string): void {
	const gone = (err: unknown) => {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
	};
	const open = (d: string) => {
		try {
			fs.chmodSync(d, 0o755);
			for (const e of fs.readdirSync(d, { withFileTypes: true }))
				if (e.isDirectory()) open(path.join(d, e.name));
		} catch (err) {
			gone(err);
		}
	};
	if (!fs.existsSync(dir)) return;
	open(dir);
	try {
		fs.rmSync(dir, { recursive: true, force: true });
	} catch (err) {
		gone(err);
	}
}

function timed(label: string, work: () => void): void {
	const t0 = performance.now();
	work();
	console.log(`integ: ${label} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

export function prepare(): void {
	for (const name of fs.existsSync(SCRATCH) ? fs.readdirSync(SCRATCH) : []) {
		const pid = Number(/^run-(\d+)$/.exec(name)?.[1]);
		if (pid && pid !== process.pid && !alive(pid)) removeTree(path.join(SCRATCH, name));
	}
	removeTree(RUN);
	fs.mkdirSync(RUNS, { recursive: true });

	timed(`built ${path.join(APP, 'web')} into ${BUILD}`, () => {
		execFileSync(
			process.execPath,
			[
				path.join(APP, 'node_modules/vite/bin/vite.js'),
				'build',
				'web',
				'--outDir',
				BUILD,
				'--emptyOutDir',
				'--logLevel',
				'error',
			],
			{ cwd: APP, stdio: 'inherit' },
		);
	});

	const scenes = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../scenes.json'), 'utf8'));
	const args = [
		path.join(TRAINING, 'scripts/tools/make_test_scenes.py'),
		'--out',
		PHOTOS,
		'--seed',
		String(scenes.seed),
	];
	for (const s of scenes.single) args.push('--single', s);
	if (scenes.binder) args.push('--binder', scenes.binder.join(','));
	if (scenes.empty) args.push('--empty');
	timed(`generated the test photos into ${PHOTOS}`, () => {
		removeTree(PHOTOS);
		execFileSync(PYTHON[0]!, [...PYTHON.slice(1), ...args], {
			env: PYTHON_ENV,
			stdio: ['ignore', 'ignore', 'inherit'],
		});
	});
}
