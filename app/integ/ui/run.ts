/**
 * `make ui` (README.md): the web build and the test photos, then the screens of screens.spec.ts compared
 * with the references of the installed Chromium. With none, the run saves them; UPDATE=1 saves them anew.
 *
 *   cd app && DATA_DIR=... node integ/ui/run.ts
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { jobs, RUN } from '../harness/config.ts';
import { prepare } from '../harness/prepare.ts';
import { REFERENCES } from './playwright.config.ts';

const saving = !fs.existsSync(REFERENCES);
prepare();
const args = [createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test'];
args.push('-c', path.join(import.meta.dirname, 'playwright.config.ts'));
if (process.env.UPDATE === '1') args.push('--update-snapshots=all');
// Every process of the run shares this run's folder (harness/config.ts).
const env = { ...process.env, INTEG_RUN: RUN, INTEG_WORKERS: String(jobs()) };
const { status } = spawnSync(process.execPath, args, { stdio: 'inherit', env });
if (saving && status === 0) console.log(`ui: no references for this Chromium; saved them in ${REFERENCES}`);
process.exitCode = status ?? 1;
