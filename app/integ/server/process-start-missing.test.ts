import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { data } from '../harness/config.ts';
import { launchServer, newDataDir } from '../harness/server.ts';

// README.md, Provision the data directory: four files must be there before the server will start.
// Configuration: "The server refuses to start, with a list of what is missing, if any required file is
// absent"; Troubleshooting: the server exits with "Missing required files".

const REQUIRED = [
	'index/card_index.faiss',
	'index/card_metadata.parquet',
	'models/siglip2-base.onnx',
	'models/card-detector.onnx',
];

/** A data directory whose index/ and models/ are folders of their own, linking every real file but `absent`. */
function provisioned(absent: string[]): string {
	const dir = newDataDir();
	for (const folder of ['index', 'models']) {
		fs.rmSync(path.join(dir, folder)); // the link to the real folder, not the folder
		fs.mkdirSync(path.join(dir, folder));
	}
	for (const file of REQUIRED.filter((f) => !absent.includes(f))) {
		fs.symlinkSync(path.join(data(), file), path.join(dir, file));
	}
	return dir;
}

/** The start on `dataDir` is refused with "Missing required files" and a list naming exactly `absent`. */
async function assertRefused(t: TestContext, dataDir: string, absent: string[]): Promise<void> {
	const launch = await launchServer(t, { dataDir });
	assert.equal(launch.started, false, 'the server does not start');
	if (launch.started) return;
	const { output } = launch.exit;
	assert.match(output, /Missing required files/);
	for (const file of REQUIRED) {
		const missing = absent.includes(file);
		assert.equal(
			output.includes(path.join(dataDir, file)),
			missing,
			`${file} ${missing ? 'is' : 'is not'} listed`,
		);
	}
}

test('2a.process.start.missing-index: without index/card_index.faiss, and with it a link to nothing, the server refuses to start with "Missing required files", listing that file alone', async (t) => {
	await assertRefused(t, provisioned(['index/card_index.faiss']), ['index/card_index.faiss']);

	// 2a.process.start.dangling-link, covered here: the file is a link whose target is gone (the check
	// that finds a file missing follows the link, so it is the same line).
	const dangling = provisioned(['index/card_index.faiss']);
	fs.symlinkSync(
		path.join(dangling, 'gone', 'card_index.faiss'),
		path.join(dangling, 'index/card_index.faiss'),
	);
	await assertRefused(t, dangling, ['index/card_index.faiss']);
});

test('2a.process.start.missing-metadata: without index/card_metadata.parquet the server refuses to start with "Missing required files", listing that file alone', async (t) => {
	await assertRefused(t, provisioned(['index/card_metadata.parquet']), ['index/card_metadata.parquet']);
});

test('2a.process.start.missing-encoder: without models/siglip2-base.onnx the server refuses to start with "Missing required files", listing that file alone', async (t) => {
	await assertRefused(t, provisioned(['models/siglip2-base.onnx']), ['models/siglip2-base.onnx']);
});

test('2a.process.start.missing-detector: without models/card-detector.onnx the server refuses to start with "Missing required files", listing that file alone', async (t) => {
	await assertRefused(t, provisioned(['models/card-detector.onnx']), ['models/card-detector.onnx']);
});

test('2a.process.start.missing-all: with index/ and models/ empty, the server refuses to start with "Missing required files", listing all four', async (t) => {
	await assertRefused(t, provisioned(REQUIRED), REQUIRED);
});

test('2a.process.start.missing-dirs: with no index/ and no models/ in the data directory, the server refuses to start with "Missing required files", listing all four', async (t) => {
	const dir = newDataDir();
	fs.rmSync(path.join(dir, 'index'));
	fs.rmSync(path.join(dir, 'models'));
	await assertRefused(t, dir, REQUIRED);
});
