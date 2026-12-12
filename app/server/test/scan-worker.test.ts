/**
 * The scan worker (Phase 6, decision 38): the real worker thread of scan-worker.ts, started by identify.ts,
 * on a model and an index made here, so that no data directory is needed. The model has the encoder's input
 * and output (`pixel_values` [1, 3, 384, 384] in, `output_embedding` [1, 768] out): each of its 768 values is
 * the mean of a 24 x 24 block of one colour plane, so a photo of one colour comes out as its three planes'
 * values, and the index holds the vectors of a red photo and of a blue one.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import { InferenceSession } from 'onnxruntime-node';
import sharp from 'sharp';
import { FlatIndex } from '../src/faiss.ts';
import { OnnxCardIdentifier, startScanWorkers } from '../src/identify.ts';
import { meta, model, RUNTIME_TELEMETRY, tempDir } from './helpers.ts';

// This process's cache folder, set before any session: the runtime's telemetry would keep its files here.
const cache = await tempDir();
process.env.XDG_CACHE_HOME = cache.dir;
after(cache.cleanup);

/**
 * The vector of a photo of one colour, each channel full (1) or empty (-1): 256 values a plane, unit length.
 */
const vector = (...planes: number[]) =>
	Float32Array.from({ length: 768 }, (_, i) => planes[i >> 8]! / Math.sqrt(768));
const photo = (r: number, g: number, b: number) =>
	sharp({ create: { width: 40, height: 56, channels: 3, background: { r, g, b } } })
		.png()
		.toBuffer();

const metadata = [meta({ scryfall_id: 'red', name: 'Red' }), meta({ scryfall_id: 'blue', name: 'Blue' })];

/** The model and an index of the red and the blue photo (or the index given) written to a new directory. */
async function files(
	index = new FlatIndex(768, Float32Array.from([...vector(1, -1, -1), ...vector(-1, -1, 1)])),
) {
	const { dir, cleanup } = await tempDir();
	const modelPath = path.join(dir, 'model.onnx');
	const indexPath = path.join(dir, 'index.faiss');
	await writeFile(modelPath, model());
	await writeFile(indexPath, index.toBuffer());
	return { modelPath, indexPath, cleanup };
}

const names = (hits: { card: { name: string } }[]) => hits.map((h) => h.card.name);

test('a scan is worked in the scan worker: neither the photo’s preparation, nor the model’s passes, nor the search of the index runs on the main thread, and the answer is the index’s', async (t) => {
	const { modelPath, indexPath, cleanup } = await files();
	const red = await photo(255, 0, 0);
	// Every scan takes its rotated pass as well.
	const workers = await startScanWorkers({
		indexPath,
		modelPath,
		rotateRetryBelow: Number.POSITIVE_INFINITY,
	});
	try {
		const id = new OnnxCardIdentifier(workers.scanners, workers.ntotal, metadata);
		// What would run on this thread if the scan did: the image library, the model, the search. (The
		// runtime's session class is typed as its factory, which has no prototype.)
		const session = (InferenceSession as unknown as { prototype: { run(): unknown } }).prototype;
		const prepared = t.mock.method(sharp.prototype, 'toBuffer');
		const passes = t.mock.method(session, 'run');
		const searched = t.mock.method(FlatIndex.prototype, 'search');

		const hits = await id.identify(red, 2);

		assert.deepEqual(names(hits), ['Red', 'Blue']);
		assert.ok(Math.abs(hits[0]!.similarity - 1) < 1e-5, `${hits[0]!.similarity}`);
		assert.deepEqual(
			[prepared.mock.callCount(), passes.mock.callCount(), searched.mock.callCount()],
			[0, 0, 0],
			'nothing of the scan on the main thread',
		);
	} finally {
		await workers.close();
		await cleanup();
	}
});

test('a photo the scan worker cannot read is refused, 400 "The image could not be read", and the worker goes on with the next scan', async () => {
	const { modelPath, indexPath, cleanup } = await files();
	const workers = await startScanWorkers({ indexPath, modelPath });
	try {
		const id = new OnnxCardIdentifier(workers.scanners, workers.ntotal, metadata);
		await assert.rejects(
			id.identify(new TextEncoder().encode('This is a note, not a photo of a card.'), 2),
			(err) =>
				err instanceof HTTPException && err.status === 400 && err.message === 'The image could not be read',
		);
		assert.deepEqual(names(await id.identify(await photo(0, 0, 255), 2)), ['Blue', 'Red']);
	} finally {
		await workers.close();
		await cleanup();
	}
});

test('with two scan workers, each with its own model, scans sent at once are each answered as the photo is alone', async () => {
	const { modelPath, indexPath, cleanup } = await files();
	const workers = await startScanWorkers({ indexPath, modelPath });
	try {
		assert.equal(workers.scanners.length, 2, 'two scan workers');
		const id = new OnnxCardIdentifier(workers.scanners, workers.ntotal, metadata);
		const [red, blue] = [await photo(255, 0, 0), await photo(0, 0, 255)];
		const answers = await Promise.all([red, blue, red, blue, blue].map((p) => id.identify(p, 1)));
		assert.deepEqual(answers.map(names), [['Red'], ['Blue'], ['Red'], ['Blue'], ['Blue']]);
	} finally {
		await workers.close();
		await cleanup();
	}
});

test('closing the scan workers lets each answer the scan in its hand and refuses a scan given once they are told to end, as one still waiting would be', async () => {
	const { modelPath, indexPath, cleanup } = await files();
	const workers = await startScanWorkers({ indexPath, modelPath });
	try {
		const red = await photo(255, 0, 0);
		const stopping = (err: unknown) =>
			err instanceof HTTPException && err.status === 503 && err.message === 'The server is stopping';
		// Each worker has a scan in hand when they are told to end, as at a stop's limit.
		const inHand = workers.scanners.map((scan) => scan(red, 1));
		const closing = workers.close();
		// The first worker has answered; a scan waiting for a worker would be given to it now, and is refused.
		const first = await inHand[0]!;
		assert.equal(first[0]!.index, 0, 'the first scan in hand answered: the red photo');
		await assert.rejects(workers.scanners[0]!(red, 1), stopping, 'refused: the server is stopping');
		const second = await inHand[1]!;
		assert.equal(second[0]!.index, 0, 'the second scan in hand answered');
		await closing;
		await assert.rejects(workers.scanners[1]!(red, 1), stopping, 'and after');
	} finally {
		await cleanup();
	}
});

test('the runtime keeps no telemetry: once the scan workers have made their sessions and scanned, nothing of it is in the cache folder', async () => {
	const { modelPath, indexPath, cleanup } = await files();
	const workers = await startScanWorkers({ indexPath, modelPath });
	try {
		const id = new OnnxCardIdentifier(workers.scanners, workers.ntotal, metadata);
		assert.deepEqual(names(await id.identify(await photo(255, 0, 0), 1)), ['Red']);
	} finally {
		await workers.close();
		await cleanup();
	}
	assert.equal(existsSync(path.join(cache.dir, RUNTIME_TELEMETRY)), false, 'no telemetry folder');
});

test('the scan workers do not start on an index whose vectors are not the size of the model’s', async () => {
	const small = await files(new FlatIndex(2, Float32Array.from([1, 0, 0, 1])));
	try {
		await assert.rejects(
			startScanWorkers({ indexPath: small.indexPath, modelPath: small.modelPath }),
			/Index dim 2 != embedder dim 768/,
		);
	} finally {
		await small.cleanup();
	}
});
