import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig, REQUIRED_FILES } from '../src/config.ts';

// `loadConfig` only computes: it reads nothing, so no data directory is needed.

test('loadConfig: every setting from the environment, every path under DATA_DIR', () => {
	const config = loadConfig({
		DATA_DIR: '/srv/mtg',
		WEB_DIST: '',
		PORT: '8080',
		HOST: '127.0.0.1',
	});
	assert.deepEqual(config, {
		dataDir: '/srv/mtg',
		dbPath: '/srv/mtg/cards.db',
		scansDir: '/srv/mtg/scans',
		modelsDir: '/srv/mtg/models',
		indexPath: '/srv/mtg/index/card_index.faiss',
		metadataPath: '/srv/mtg/index/card_metadata.parquet',
		embedModelPath: '/srv/mtg/models/siglip2-base.onnx',
		detectorModelPath: '/srv/mtg/models/card-detector.onnx',
		webDist: null,
		host: '127.0.0.1',
		port: 8080,
	});
});

test('loadConfig defaults: the repository data directory, app/dist, 0.0.0.0:3000', () => {
	// This file is app/server/test/, config.ts is app/server/src/.
	const app = path.resolve(import.meta.dirname, '../..');
	const data = path.resolve(app, '../data');
	// The whole configuration: the data directory is the checkout's data/, and every path of the library,
	// the photos, the index and the models is under it, wherever the process was started from: here from
	// the root of the file system, not from app/ (nothing is awaited while the folder is changed).
	const from = process.cwd();
	process.chdir(path.parse(from).root);
	let config: ReturnType<typeof loadConfig>;
	try {
		config = loadConfig({});
	} finally {
		process.chdir(from);
	}
	assert.deepEqual(config, {
		dataDir: data,
		dbPath: path.join(data, 'cards.db'),
		scansDir: path.join(data, 'scans'),
		modelsDir: path.join(data, 'models'),
		indexPath: path.join(data, 'index', 'card_index.faiss'),
		metadataPath: path.join(data, 'index', 'card_metadata.parquet'),
		embedModelPath: path.join(data, 'models', 'siglip2-base.onnx'),
		detectorModelPath: path.join(data, 'models', 'card-detector.onnx'),
		webDist: path.join(app, 'dist'),
		host: '0.0.0.0',
		port: 3000,
	});
});

test('loadConfig: WEB_DIST empty means API-only, anything else is made absolute', () => {
	assert.equal(loadConfig({ WEB_DIST: '' }).webDist, null);
	assert.equal(loadConfig({ WEB_DIST: 'x/dist' }).webDist, path.resolve('x/dist'));
	assert.equal(loadConfig({ WEB_DIST: '/opt/web' }).webDist, '/opt/web');
});

test('loadConfig: numbers that are missing, not numeric or not positive fall back to the default', () => {
	for (const value of ['abc', '0', '-5', '']) {
		const config = loadConfig({ PORT: value });
		assert.equal(config.port, 3000, `PORT=${JSON.stringify(value)}`);
	}
	assert.equal(loadConfig({ PORT: '8080' }).port, 8080);
});

test('REQUIRED_FILES are the four files the derived paths point at', () => {
	const config = loadConfig({ DATA_DIR: '/srv/mtg' });
	assert.deepEqual(
		REQUIRED_FILES.map((file) => path.join(config.dataDir, file)),
		[config.indexPath, config.metadataPath, config.embedModelPath, config.detectorModelPath],
	);
});
