/**
 * The find worker (Phase 5, Experiment 12): the real worker thread of find-worker.ts, started by find.ts, on a
 * detector made here, so that no data directory is needed. The detector finds one card in the middle of its
 * square whose confidence is the mean of its input: a white photo holds a card, a black one none.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import { InferenceSession } from 'onnxruntime-node';
import sharp from 'sharp';
import { startFindWorker } from '../src/find.ts';
import { detector, model, RUNTIME_TELEMETRY, tempDir } from './helpers.ts';

// This process's cache folder, set before any session: the runtime's telemetry would keep its files here.
const cache = await tempDir();
process.env.XDG_CACHE_HOME = cache.dir;
after(cache.cleanup);

/** A 400 x 400 photo of one colour. */
const photo = (level: number) =>
	sharp({ create: { width: 400, height: 400, channels: 3, background: { r: level, g: level, b: level } } })
		.jpeg()
		.toBuffer();

/** The detector written to a new directory. */
async function files() {
	const { dir, cleanup } = await tempDir();
	const modelPath = path.join(dir, 'card-detector.onnx');
	await writeFile(modelPath, detector({ cx: 320, cy: 320, w: 200, h: 280, angle: 0 }));
	return { modelPath, cleanup };
}

const stopping = (err: unknown) =>
	err instanceof HTTPException && err.status === 503 && err.message === 'The server is stopping';

test('a photo is worked on in the find worker: neither its decoding nor the detector’s run runs on the main thread, and the answer is the detector’s', async (t) => {
	const { modelPath, cleanup } = await files();
	const worker = await startFindWorker(modelPath);
	try {
		const [white, black] = [await photo(255), await photo(0)];
		// What would run on this thread if the find did: the image library, the model. (The runtime's session
		// class is typed as its factory, which has no prototype.)
		const session = (InferenceSession as unknown as { prototype: { run(): unknown } }).prototype;
		const decoded = t.mock.method(sharp.prototype, 'toBuffer');
		const runs = t.mock.method(session, 'run');

		const card = await worker.find(white);
		const none = await worker.find(black);

		assert.deepEqual([decoded.mock.callCount(), runs.mock.callCount()], [0, 0], 'nothing on the main thread');
		assert.equal(card.found, 1);
		const cut = await sharp(card.jpeg!).metadata();
		assert.deepEqual([cut.format, cut.width, cut.height], ['jpeg', 488, 680], 'the card cut out');
		assert.deepEqual(none, { found: 0, jpeg: null });
	} finally {
		await worker.close();
		await cleanup();
	}
});

test('photos sent at once are each answered as the photo is alone, and one the find worker cannot read is refused, 400 "The image could not be read", without holding the others', async () => {
	const { modelPath, cleanup } = await files();
	const worker = await startFindWorker(modelPath);
	try {
		const [white, black] = [await photo(255), await photo(0)];
		const note = new TextEncoder().encode('This is a note, not a photo of a card.');
		const answers = await Promise.all(
			[white, note, black, white].map((p) =>
				worker.find(p).then(
					(a) => a.found,
					(err: Error) => (err instanceof HTTPException ? `${err.status} ${err.message}` : err.message),
				),
			),
		);
		assert.deepEqual(answers, [1, '400 The image could not be read', 0, 1]);
	} finally {
		await worker.close();
		await cleanup();
	}
});

test('closing the find worker lets it answer the photos it was given and refuses a photo given once it is told to end', async () => {
	const { modelPath, cleanup } = await files();
	const worker = await startFindWorker(modelPath);
	try {
		const white = await photo(255);
		const given = worker.find(white);
		const closing = worker.close();
		assert.equal((await given).found, 1, 'the photo given answered');
		await assert.rejects(worker.find(white), stopping, 'refused: the server is stopping');
		await closing;
		await assert.rejects(worker.find(white), stopping, 'and after');
	} finally {
		await cleanup();
	}
});

test('the runtime keeps no telemetry: once the find worker has made its session and found a card, nothing of it is in the cache folder', async () => {
	const { modelPath, cleanup } = await files();
	const worker = await startFindWorker(modelPath);
	try {
		assert.equal((await worker.find(await photo(255))).found, 1);
	} finally {
		await worker.close();
		await cleanup();
	}
	assert.equal(existsSync(path.join(cache.dir, RUNTIME_TELEMETRY)), false, 'no telemetry folder');
});

test('the find worker does not start on a detector it cannot load, nor on another model in its place', async () => {
	const { dir, cleanup } = await tempDir();
	try {
		await assert.rejects(startFindWorker(path.join(dir, 'nope.onnx')), /nope\.onnx|Load model/);
		// The encoder's input and output (the test's own encoder) where the detector's are expected.
		const encoder = path.join(dir, 'card-detector.onnx');
		await writeFile(encoder, model());
		await assert.rejects(startFindWorker(encoder), /Unexpected ONNX graph: inputs=pixel_values/);
	} finally {
		await cleanup();
	}
});
