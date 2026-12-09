/**
 * Layer 2b on Playwright's runner (Phase 6, Browser harness). Run by run.ts; every test makes its
 * own server and browser contexts through the fixtures in harness/web.ts. No time limit is typed in:
 * each wait has the measured bound, and a test as a whole has none. A `test.only` fails the run, so
 * that a focused test cannot make the layer pass with the rest unrun.
 */
import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { LAUNCH, RUN, WAIT_MS } from './harness/config.ts';

const bound = Number.isFinite(WAIT_MS) ? WAIT_MS : 0;

export default defineConfig({
	testDir: 'web',
	testMatch: '**/*.spec.ts',
	outputDir: path.join(RUN, 'playwright'),
	forbidOnly: true,
	fullyParallel: true,
	workers: process.env.INTEG_WORKERS ? Number(process.env.INTEG_WORKERS) : undefined,
	retries: 0,
	timeout: 0,
	expect: { timeout: bound },
	reporter: 'list',
	use: {
		headless: true,
		launchOptions: LAUNCH,
		reducedMotion: 'reduce',
		actionTimeout: bound,
		navigationTimeout: bound,
	},
});
