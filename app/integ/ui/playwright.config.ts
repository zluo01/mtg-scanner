/**
 * The screenshot check's runner settings: the harness's own (../playwright.config.ts), with the tests of
 * this folder and the references kept on this machine for the installed Chromium. The comparison is the
 * tool's own, with its default tolerance (README.md). Run by run.ts.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { CHROMIUM } from '../harness/config.ts';
import base from '../playwright.config.ts';

/** A reference fits the browser that drew it: each Chromium version has a folder of its own, which git ignores. */
const version = execFileSync(CHROMIUM, ['--version'], { encoding: 'utf8' }).match(/\d+(\.\d+)+/)![0];
const folder = `__screenshots__/chromium-${version}`;
export const REFERENCES = path.join(import.meta.dirname, folder);

export default defineConfig(base, {
	testDir: '.',
	snapshotPathTemplate: `{testDir}/${folder}/{arg}{ext}`,
	// A reference that does not exist is saved and its test passes; one that does is compared.
	updateSnapshots: 'missing',
});
