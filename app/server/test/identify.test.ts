import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Embedder } from '../src/embedder.ts';
import { FlatIndex } from '../src/faiss.ts';
import { bestRows, OnnxCardIdentifier, type Scanner } from '../src/identify.ts';
import { meta } from './helpers.ts';

const unit = (...v: number[]) => {
	const n = Math.hypot(...v);
	return Float32Array.from(v.map((x) => x / n));
};

/** Upright image looks like row 1 weakly; rotated looks like row 0 strongly. */
function fakeEmbedder(calls: string[]): Embedder {
	return {
		dim: 2,
		async embed(_image, options) {
			calls.push(options?.rotate180 ? 'rotated' : 'upright');
			return options?.rotate180 ? unit(1, 0) : unit(0.6, 0.8);
		},
	};
}

/** Records each orientation asked for and answers with the vector given for it. */
function scriptedEmbedder(calls: string[], upright: Float32Array, rotated = upright): Embedder {
	return {
		dim: 2,
		async embed(_image, options) {
			calls.push(options?.rotate180 ? 'rotated' : 'upright');
			return options?.rotate180 ? rotated : upright;
		},
	};
}

const index = new FlatIndex(2, Float32Array.from([...unit(1, 0), ...unit(0, 1)]));
const metadata = [meta({ scryfall_id: 'row0', name: 'Row 0' }), meta({ scryfall_id: 'row1', name: 'Row 1' })];

/**
 * An identifier on this index whose scanners (one, or as many as asked) run `bestRows` with this embedder in
 * this thread, as the server's scan workers do in theirs.
 */
const inThisThread = (embedder: Embedder, rotateRetryBelow?: number, scanners = 1) =>
	new OnnxCardIdentifier(
		Array.from(
			{ length: scanners },
			(): Scanner => (image, k) => bestRows(embedder, index, image, k, rotateRetryBelow),
		),
		index.ntotal,
		metadata,
	);

test('retries rotated when the best hit is below the threshold and keeps the better orientation', async () => {
	const calls: string[] = [];
	const id = inThisThread(fakeEmbedder(calls), 0.9);
	const hits = await id.identify(new Uint8Array(1), 2);
	assert.deepEqual(calls, ['upright', 'rotated']);
	assert.equal(hits[0]!.card.scryfall_id, 'row0');
	assert.ok(Math.abs(hits[0]!.similarity - 1) < 1e-6);
});

test('does not retry when the upright hit is strong enough', async () => {
	const calls: string[] = [];
	const id = inThisThread(fakeEmbedder(calls), 0.5);
	const hits = await id.identify(new Uint8Array(1), 1);
	assert.deepEqual(calls, ['upright']);
	assert.equal(hits[0]!.card.scryfall_id, 'row1');
});

test('keeps the upright hits when the rotated pass scores lower', async () => {
	const calls: string[] = [];
	// Upright: row 1 at 0.8, row 0 at 0.6. Rotated: row 0 at 0.75, row 1 at 0.66. Both are below the
	// threshold, so the retry runs, and it loses.
	const embedder = scriptedEmbedder(calls, unit(0.6, 0.8), unit(0.75, 0.66));
	const id = inThisThread(embedder, 0.9);
	const hits = await id.identify(new Uint8Array(1), 2);
	assert.deepEqual(calls, ['upright', 'rotated']);
	assert.deepEqual(
		hits.map((h) => h.card.scryfall_id),
		['row1', 'row0'],
	);
	assert.ok(Math.abs(hits[0]!.similarity - 0.8) < 1e-6);
	assert.ok(Math.abs(hits[1]!.similarity - 0.6) < 1e-6);
});

test('does not retry when the best score equals the threshold', async () => {
	const calls: string[] = [];
	// 0.5 is exact in float32, so the best score is the threshold itself, not a hair either side.
	const embedder = scriptedEmbedder(calls, Float32Array.from([0.5, 0]));
	const id = inThisThread(embedder, 0.5);
	const hits = await id.identify(new Uint8Array(1), 1);
	assert.equal(hits[0]!.similarity, 0.5);
	assert.deepEqual(calls, ['upright']);
});

test('never retries unless a threshold is given', async () => {
	const calls: string[] = [];
	// The worst score there is: both rows at -1.
	const id = inThisThread(scriptedEmbedder(calls, Float32Array.from([-1, -1])));
	const hits = await id.identify(new Uint8Array(1), 1);
	assert.equal(hits[0]!.similarity, -1);
	assert.deepEqual(calls, ['upright']);
});

test('an empty index identifies nothing, with or without the retry', async () => {
	const empty = new FlatIndex(2, new Float32Array(0));
	const embedder = scriptedEmbedder([], unit(1, 0));
	assert.deepEqual(await bestRows(embedder, empty, new Uint8Array(1), 5), []);
	assert.deepEqual(await bestRows(embedder, empty, new Uint8Array(1), 5, 0.9), []);
});

test('indexed counts printings, not index rows: the two rows of a two-faced card are one printing', () => {
	const id = new OnnxCardIdentifier([], 3, [
		meta({ scryfall_id: 'dfc', name: 'Front Face' }),
		meta({ scryfall_id: 'dfc', name: 'Back Face' }),
		meta({ scryfall_id: 'other', name: 'Other' }),
	]);
	assert.equal(id.indexed, 2);
});

test('refuses an index whose vectors are not one per metadata row', () => {
	assert.throws(
		() => new OnnxCardIdentifier([], 2, metadata.slice(0, 1)),
		/Index has 2 vectors but metadata has 1 rows/,
	);
});

// The pool (Phase 6, decision 38): two scans at once; the others wait in the order they arrive, and a scan
// answered, failed or not, lets the next one in.

test('two scans are worked on at once, and those waiting are let in in the order they arrive', async () => {
	// Each pass, as it begins: its scan (the photo's first byte), and how the test finishes it.
	const passes: { scan: number; finish: () => void }[] = [];
	let begun = () => {};
	const embedder: Embedder = {
		dim: 2,
		embed: (image) =>
			new Promise((resolve) => {
				passes.push({ scan: image[0]!, finish: () => resolve(unit(1, 0)) });
				begun();
			}),
	};
	const begins = (scan: number) =>
		new Promise<void>((resolve) => {
			begun = () => passes.some((p) => p.scan === scan) && resolve();
			begun();
		});
	const scanned = () => passes.map((p) => p.scan);
	const id = inThisThread(embedder, undefined, 2);
	const scans = [1, 2, 3, 4].map((n) => id.identify(Uint8Array.of(n), 1));
	await begins(2);
	assert.deepEqual(scanned(), [1, 2]);
	passes[1]!.finish();
	await begins(3);
	assert.deepEqual(scanned(), [1, 2, 3]);
	passes[0]!.finish();
	await begins(4);
	assert.deepEqual(scanned(), [1, 2, 3, 4]);
	passes[2]!.finish();
	passes[3]!.finish();
	await Promise.all(scans);
});

test('a scan that fails lets the next one in, as one that succeeds does', async () => {
	// The photos of the odd scans cannot be read.
	const embedder: Embedder = {
		dim: 2,
		async embed(image) {
			if (image[0]! % 2 === 1) throw new Error(`photo ${image[0]} could not be read`);
			return unit(1, 0);
		},
	};
	// One scanner: scan 2 waits behind a failure, scan 3 behind a success, scan 4 behind a failure.
	const id = inThisThread(embedder);
	const answers = [1, 2, 3, 4].map((n) =>
		id.identify(Uint8Array.of(n), 1).then(
			(hits) => hits[0]?.card.scryfall_id,
			(err: Error) => err.message,
		),
	);
	assert.deepEqual(await Promise.all(answers), [
		'photo 1 could not be read',
		'row0',
		'photo 3 could not be read',
		'row0',
	]);
});
