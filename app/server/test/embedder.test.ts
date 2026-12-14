import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import sharp from 'sharp';
import {
	coreThreads,
	cpuLimit,
	createEmbedder,
	l2Normalize,
	preprocess,
	readCpuinfo,
	readCpuMax,
} from '../src/embedder.ts';
import { FAKE_JPEG, model, RUNTIME_TELEMETRY, tempDir } from './helpers.ts';

// This process's cache folder, set before any session: the runtime's telemetry would keep its files here.
const cache = await tempDir();
process.env.XDG_CACHE_HOME = cache.dir;
after(cache.cleanup);

// Written out, not imported: the model was exported for 384 x 384 inputs.
const SIDE = 384;
const PLANE = SIDE * SIDE;

type Rgb = [r: number, g: number, b: number];

/** A 40 x 56 PNG of one colour; giving `alpha` makes it a four-channel image. */
function solid([r, g, b]: Rgb, alpha?: number): Promise<Buffer> {
	const channels = alpha === undefined ? 3 : 4;
	return sharp({ create: { width: 40, height: 56, channels, background: { r, g, b, alpha: alpha ?? 1 } } })
		.png()
		.toBuffer();
}

/** An 8 x 8 PNG with one colour in each quarter. */
function quarters(topLeft: Rgb, topRight: Rgb, bottomLeft: Rgb, bottomRight: Rgb): Promise<Buffer> {
	const size = 8;
	const half = size / 2;
	const raw = Buffer.alloc(size * size * 3);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const top = x < half ? topLeft : topRight;
			const bottom = x < half ? bottomLeft : bottomRight;
			raw.set(y < half ? top : bottom, (y * size + x) * 3);
		}
	}
	return sharp(raw, { raw: { width: size, height: size, channels: 3 } })
		.png()
		.toBuffer();
}

/** The distinct values found in each of the three planes. */
const planeValues = (chw: Float32Array) =>
	[0, 1, 2].map((p) => [...new Set(chw.subarray(p * PLANE, (p + 1) * PLANE))]);

/** `[r, g, b]` at the top left, top right, bottom left and bottom right pixel. */
const corners = (chw: Float32Array) =>
	[0, SIDE - 1, PLANE - SIDE, PLANE - 1].map((i) => [chw[i], chw[i + PLANE], chw[i + 2 * PLANE]]);

const scaled = (level: number) => Math.fround(level / 127.5 - 1);

test('preprocess returns 384 x 384 R, G and B planes scaled to pixel / 127.5 - 1', async () => {
	const red = await preprocess(await solid([255, 0, 0]));
	assert.ok(red instanceof Float32Array);
	assert.equal(red.length, 3 * 384 * 384);
	assert.deepEqual(planeValues(red), [[1], [-1], [-1]]);

	// A different level in every channel, so a swapped channel or another scale cannot pass.
	assert.deepEqual(planeValues(await preprocess(await solid([0, 128, 255]))), [[-1], [scaled(128)], [1]]);
	assert.deepEqual(planeValues(await preprocess(await solid([255, 0, 51]))), [[1], [-1], [scaled(51)]]);
	assert.equal(scaled(51), -0.6000000238418579);
});

test('preprocess drops the alpha channel', async () => {
	const opaque = await solid([0, 255, 0], 1);
	assert.equal((await sharp(opaque).metadata()).channels, 4, 'the fixture has an alpha channel');
	const chw = await preprocess(opaque);
	assert.equal(chw.length, 3 * PLANE);
	assert.deepEqual(planeValues(chw), [[-1], [1], [-1]]);

	// Half transparent: only the shape is asserted, because sharp premultiplies while it resizes and
	// a colour can come back a level or two off.
	assert.equal((await preprocess(await solid([255, 0, 51], 0.5))).length, 3 * PLANE);
});

test('preprocess expands a one-channel image to three equal planes', async () => {
	const grey = sharp({
		create: { width: 8, height: 8, channels: 3, background: { r: 128, g: 128, b: 128 } },
	}).toColourspace('b-w');
	for (const image of [await grey.clone().png().toBuffer(), await grey.clone().jpeg().toBuffer()]) {
		assert.equal((await sharp(image).metadata()).channels, 1, 'the fixture has one channel');
		assert.deepEqual(planeValues(await preprocess(image)), [[scaled(128)], [scaled(128)], [scaled(128)]]);
	}
});

test('rotate180 turns the image upside down before it is embedded', async () => {
	const image = await quarters([255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]);
	const red = [1, -1, -1];
	const green = [-1, 1, -1];
	const blue = [-1, -1, 1];
	const white = [1, 1, 1];
	assert.deepEqual(corners(await preprocess(image)), [red, green, blue, white]);
	assert.deepEqual(corners(await preprocess(image, { rotate180: false })), [red, green, blue, white]);
	// Opposite corners change places; a mirror image would swap only left and right, or top and bottom.
	assert.deepEqual(corners(await preprocess(image, { rotate180: true })), [white, blue, green, red]);
});

test('preprocess rejects bytes that are not an image', async () => {
	await assert.rejects(preprocess(FAKE_JPEG));
	await assert.rejects(preprocess(new Uint8Array(0)));
	await assert.rejects(preprocess(new Uint8Array([1, 2, 3])));
});

test('l2Normalize scales a vector to unit length in place', () => {
	const v = Float32Array.from([3, 4]);
	assert.equal(l2Normalize(v), v, 'the same array comes back');
	assert.deepEqual(v, Float32Array.from([0.6, 0.8]));

	assert.deepEqual(l2Normalize(new Float32Array(3)), new Float32Array(3), 'a zero vector stays zero');
	// Within 1e-4 of unit length already: left as it is.
	assert.deepEqual(l2Normalize(Float32Array.from([1.00005, 0])), Float32Array.from([1.00005, 0]));
	assert.deepEqual(l2Normalize(Float32Array.from([1.001, 0])), Float32Array.from([1, 0]));
});

test('a pass gets one thread per physical core of a /proc/cpuinfo listing, and no count where none is named or there is no listing', () => {
	const processor = (n: number, pkg: number, core: number) =>
		`processor\t: ${n}\nphysical id\t: ${pkg}\nsiblings\t: 4\ncore id\t\t: ${core}\ncpu cores\t: 2\n`;
	// Two cores of two threads each, then two packages whose cores have the same ids.
	const smt = [processor(0, 0, 0), processor(1, 0, 1), processor(2, 0, 0), processor(3, 0, 1)].join('\n');
	const packages = [processor(0, 0, 0), processor(1, 1, 0)].join('\n');
	assert.deepEqual(coreThreads(smt), { intraOpNumThreads: 2 });
	assert.deepEqual(coreThreads(packages), { intraOpNumThreads: 2 });
	// A listing without core ids, as some kernels write, and a system with no listing to read.
	const noCores = 'processor\t: 0\nBogoMIPS\t: 50.00\n\nprocessor\t: 1\nBogoMIPS\t: 50.00\n';
	assert.deepEqual(coreThreads(noCores), {});
	assert.deepEqual(coreThreads(readCpuinfo(path.join(os.tmpdir(), 'no-such-cpuinfo'))), {});
});

test('a pass gets no more threads than the whole CPUs its control group may use, read from the cpu.max of its own group', async () => {
	const processor = (n: number) => `processor\t: ${n}\nphysical id\t: 0\ncore id\t\t: ${n}\n`;
	const twelve = Array.from({ length: 12 }, (_, n) => processor(n)).join('\n');
	// What Docker writes for --cpus 4, for 2.5 and for half a CPU; no limit; nothing to read.
	assert.equal(cpuLimit('400000 100000\n'), 4);
	assert.equal(cpuLimit('250000 100000\n'), 2.5);
	assert.equal(cpuLimit('max 100000\n'), Infinity);
	assert.equal(cpuLimit(''), Infinity);
	assert.equal(cpuLimit('400000\n'), Infinity, 'no period');
	assert.deepEqual(coreThreads(twelve, cpuLimit('400000 100000\n')), { intraOpNumThreads: 4 });
	assert.deepEqual(coreThreads(twelve, 2.5), { intraOpNumThreads: 2 }, 'whole CPUs');
	assert.deepEqual(coreThreads(twelve, 0.5), { intraOpNumThreads: 1 }, 'never none');
	assert.deepEqual(coreThreads(twelve, 16), { intraOpNumThreads: 12 }, 'a limit above the cores');
	assert.deepEqual(coreThreads(twelve, cpuLimit('max 100000\n')), { intraOpNumThreads: 12 });
	assert.deepEqual(coreThreads('', 4), { intraOpNumThreads: 4 }, 'no listing, a limit');

	// The group is the process's own: the path /proc/self/cgroup names, under the mounted hierarchy.
	const { dir, cleanup } = await tempDir();
	after(cleanup);
	await mkdir(path.join(dir, 'sys/docker/abc'), { recursive: true });
	await writeFile(path.join(dir, 'sys/docker/abc/cpu.max'), '400000 100000\n');
	await writeFile(path.join(dir, 'cgroup'), '0::/docker/abc\n');
	assert.equal(readCpuMax(path.join(dir, 'cgroup'), path.join(dir, 'sys')), '400000 100000\n');
	// In a container the group is the root of what it sees.
	await writeFile(path.join(dir, 'sys/cpu.max'), 'max 100000\n');
	await writeFile(path.join(dir, 'rooted'), '0::/\n');
	assert.equal(readCpuMax(path.join(dir, 'rooted'), path.join(dir, 'sys')), 'max 100000\n');
	// A listing that names no group of the unified hierarchy: the root's.
	await writeFile(path.join(dir, 'named'), '1:net_cls:/\n');
	assert.equal(readCpuMax(path.join(dir, 'named'), path.join(dir, 'sys')), 'max 100000\n');
	// A group with no cpu.max (the machine's own root), and a system with no control groups to read.
	await writeFile(path.join(dir, 'elsewhere'), '0::/user.slice\n');
	assert.equal(readCpuMax(path.join(dir, 'elsewhere'), path.join(dir, 'sys')), '');
	assert.equal(readCpuMax(path.join(dir, 'no-such-file'), path.join(dir, 'sys')), '');
});

test('createEmbedder gets as far as loading the model', async () => {
	const { dir, cleanup } = await tempDir();
	// Starting the runtime writes a debug log and a session file into the temp directory. Pointed at
	// this test's own directory, they are removed with it.
	const { TMPDIR } = process.env;
	process.env.TMPDIR = dir;
	try {
		// The file does not exist, so the only acceptable failure is the one about the model.
		await assert.rejects(createEmbedder(path.join(dir, 'nope.onnx')), /Load model|nope\.onnx/);
	} finally {
		if (TMPDIR === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = TMPDIR;
		await cleanup();
	}
});

test('the runtime keeps no telemetry: once a session is made on the main thread, as make parity makes it, nothing of it is in the cache folder', async () => {
	const { dir, cleanup } = await tempDir();
	try {
		const modelPath = path.join(dir, 'model.onnx');
		await writeFile(modelPath, model());
		const embedder = await createEmbedder(modelPath);
		assert.equal((await embedder.embed(await solid([255, 0, 0]))).length, 768);
	} finally {
		await cleanup();
	}
	assert.equal(existsSync(path.join(cache.dir, RUNTIME_TELEMETRY)), false, 'no telemetry folder');
});
