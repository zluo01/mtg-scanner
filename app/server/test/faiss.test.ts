import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { FlatIndex, parseFlatIndexHeader, readFlatIndex } from '../src/faiss.ts';
import { tempDir } from './helpers.ts';

const unit = (...v: number[]) => {
	const n = Math.hypot(...v);
	return v.map((x) => x / n);
};

test('search returns best inner products first', () => {
	const rows = [unit(1, 0, 0, 0), unit(0, 1, 0, 0), unit(1, 1, 0, 0), unit(0, 0, 1, 0)];
	const index = new FlatIndex(4, Float32Array.from(rows.flat()));
	assert.equal(index.ntotal, 4);
	const hits = index.search(Float32Array.from(unit(1, 0.1, 0, 0)), 2);
	assert.deepEqual(
		hits.map((h) => h.index),
		[0, 2],
	);
	assert.ok(hits[0]!.score > hits[1]!.score);
	assert.ok(Math.abs(hits[0]!.score - unit(1, 0.1, 0, 0)[0]!) < 1e-6);
});

test('search handles k larger than ntotal and k = 0', () => {
	const index = new FlatIndex(2, Float32Array.from([1, 0, 0, 1]));
	assert.equal(index.search(Float32Array.from([1, 0]), 10).length, 2);
	assert.equal(index.search(Float32Array.from([1, 0]), 0).length, 0);
});

test('search rejects wrong query dim', () => {
	const index = new FlatIndex(2, Float32Array.from([1, 0]));
	assert.throws(() => index.search(Float32Array.from([1, 0, 0]), 1));
});

test('search works for dims that are not multiples of 4', () => {
	const index = new FlatIndex(5, Float32Array.from([...unit(1, 1, 1, 1, 1), ...unit(0, 0, 0, 0, 1)]));
	const hits = index.search(Float32Array.from(unit(0, 0, 0, 0, 1)), 1);
	assert.equal(hits[0]!.index, 1);
});

test('search moves earlier hits down, row and score together, when a later row scores higher', () => {
	// Rows 3 and 4 arrive last and outrank everything before them, so each insertion has to shift.
	const index = new FlatIndex(1, Float32Array.from([0.1, 0.5, 0.3, 0.9, 0.7]));
	const hits = index.search(Float32Array.from([1]), 3);
	assert.deepEqual(
		hits.map((h) => h.index),
		[3, 4, 1],
	);
	for (const [i, score] of [0.9, 0.7, 0.5].entries()) {
		assert.ok(Math.abs(hits[i]!.score - score) < 1e-6, `hit ${i} scores ${hits[i]!.score}, not ${score}`);
	}
});

// "Best first" is all faiss.ts promises. Lowest row first among equal scores is what the code does
// today, pinned here so a change to it is noticed.
test('search returns equal scores lowest row first', () => {
	const same = new FlatIndex(1, Float32Array.from([0.5, 0.5, 0.5, 0.5]));
	const rows = (index: FlatIndex, query: number[], k: number) =>
		index.search(Float32Array.from(query), k).map((h) => h.index);
	assert.deepEqual(rows(same, [1], 2), [0, 1], 'a full buffer keeps the rows it has');
	assert.deepEqual(rows(same, [1], 4), [0, 1, 2, 3]);

	const mixed = new FlatIndex(2, Float32Array.from([1, 0, 0, 1, 1, 0]));
	assert.deepEqual(rows(mixed, [1, 0], 3), [0, 2, 1], 'the later of two equal rows goes behind the earlier');
	assert.deepEqual(rows(mixed, [1, 0], 1), [0]);
});

test('an empty index and a k below zero give no hits', () => {
	const empty = new FlatIndex(4, new Float32Array(0));
	assert.equal(empty.ntotal, 0);
	assert.deepEqual(empty.search(Float32Array.from([1, 0, 0, 0]), 5), []);
	const header = empty.toBuffer();
	assert.equal(header.length, 45, 'an empty index is a header and nothing else');
	assert.deepEqual(parseFlatIndexHeader(header), { dim: 4, ntotal: 0, dataOffset: 45 });

	const index = new FlatIndex(2, Float32Array.from([1, 0, 0, 1]));
	assert.deepEqual(index.search(Float32Array.from([1, 0]), -1), []);
});

test('constructor rejects a buffer that is not whole rows and a dim below 1', () => {
	assert.throws(
		() => new FlatIndex(2, new Float32Array(3)),
		/^Error: Vector buffer length 3 is not a multiple of dim 2$/,
	);
	assert.throws(() => new FlatIndex(3, new Float32Array(4)), /length 4 is not a multiple of dim 3/);
	assert.throws(() => new FlatIndex(0, new Float32Array(0)), /length 0 is not a multiple of dim 0/);
	// 4 is a multiple of -2, so only the check on dim itself refuses this one.
	assert.throws(() => new FlatIndex(-2, new Float32Array(4)));
});

test('row returns a view of that row, not a copy', () => {
	const index = new FlatIndex(2, Float32Array.from([1, 2, 3, 4, 5, 6]));
	assert.deepEqual(Array.from(index.row(0)), [1, 2]);
	assert.deepEqual(Array.from(index.row(1)), [3, 4]);
	assert.deepEqual(Array.from(index.row(2)), [5, 6]);
	assert.equal(index.row(1).buffer, index.vectors.buffer);
	assert.equal(index.row(1).byteOffset, index.vectors.byteOffset + 2 * Float32Array.BYTES_PER_ELEMENT);
});

test('round-trips through the FAISS on-disk format', async () => {
	const { dir, cleanup } = await tempDir();
	try {
		const original = new FlatIndex(
			3,
			Float32Array.from([...unit(1, 2, 3), ...unit(-1, 0, 1), ...unit(0, 0, 1)]),
		);
		const file = path.join(dir, 'index.faiss');
		await writeFile(file, original.toBuffer());

		const loaded = await readFlatIndex(file);
		assert.equal(loaded.dim, 3);
		assert.equal(loaded.ntotal, 3);
		assert.deepEqual(Array.from(loaded.vectors), Array.from(original.vectors));
		assert.equal(loaded.search(Float32Array.from(unit(0, 0, 1)), 1)[0]!.index, 2);
	} finally {
		await cleanup();
	}
});

test('header parsing rejects other index types and corrupt counts', () => {
	const good = new FlatIndex(2, Float32Array.from([1, 0])).toBuffer();
	assert.deepEqual(parseFlatIndexHeader(good), { dim: 2, ntotal: 1, dataOffset: 45 });

	const l2 = Buffer.from(good);
	l2.write('IxF2', 0, 'ascii');
	assert.throws(() => parseFlatIndexHeader(l2), /IndexFlatIP/);

	const bad = Buffer.from(good);
	bad.writeBigUInt64LE(99n, 37);
	assert.throws(() => parseFlatIndexHeader(bad), /vector count/);

	assert.throws(() => parseFlatIndexHeader(Buffer.alloc(10)), /too small/);
});

test('header parsing rejects a metric other than inner product', () => {
	const l2Metric = new FlatIndex(2, Float32Array.from([1, 0])).toBuffer();
	// metric_type is the int32 after fourcc, d, ntotal, two dummies and is_trained: byte 33.
	l2Metric.writeInt32LE(1, 33);
	assert.throws(
		() => parseFlatIndexHeader(l2Metric),
		/^Error: Unsupported FAISS metric 1 \(expected inner product\)$/,
	);
});

test('truncated file is rejected', async () => {
	const { dir, cleanup } = await tempDir();
	try {
		const buf = new FlatIndex(4, Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0])).toBuffer();
		const file = path.join(dir, 'short.faiss');
		await writeFile(file, buf.subarray(0, buf.length - 4));
		await assert.rejects(readFlatIndex(file), /truncated/);
	} finally {
		await cleanup();
	}
});
