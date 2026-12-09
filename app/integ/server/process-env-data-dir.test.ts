import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { launchServer, newDataDir } from '../harness/server.ts';

// README.md, Configuration: DATA_DIR is the root of all persistent state, and "the server refuses to start,
// with a list of what is missing, if any required file is absent"; Troubleshooting: it exits with "Missing
// required files" (provision the four files, "or point DATA_DIR at the right place").

const REQUIRED = [
	'index/card_index.faiss',
	'index/card_metadata.parquet',
	'models/siglip2-base.onnx',
	'models/card-detector.onnx',
];

/**
 * A start with DATA_DIR naming `dataDir` is refused with "Missing required files" and a list naming all four
 * files under it. (The harness keeps the server's output in a data directory of its own.)
 */
async function assertRefused(t: TestContext, dataDir: string): Promise<void> {
	const launch = await launchServer(t, { env: { DATA_DIR: dataDir } });
	assert.equal(launch.started, false, 'the server does not start');
	if (launch.started) return;
	const { output } = launch.exit;
	assert.match(output, /Missing required files/);
	for (const file of REQUIRED) assert.ok(output.includes(path.join(dataDir, file)), `${file} is listed`);
}

test('2a.process.env.data-dir-missing: with DATA_DIR naming a directory that does not exist, the server refuses to start with "Missing required files", listing all four under it', async (t) => {
	const nowhere = path.join(newDataDir(), 'not-made');
	assert.equal(fs.existsSync(nowhere), false, 'the state: no such directory');

	await assertRefused(t, nowhere);
});

test('2a.process.env.data-dir-file: with DATA_DIR naming a regular file, the server refuses to start with "Missing required files", listing all four under it', async (t) => {
	// As when DATA_DIR is pointed at the data bundle itself rather than where it was unpacked.
	const file = path.join(newDataDir(), 'mtg-scanner-data-20260903.tar.gz');
	fs.writeFileSync(file, 'not unpacked');

	await assertRefused(t, file);
});
