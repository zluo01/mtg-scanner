import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { OrientedBox } from '../src/lib/yolo.ts';
import { withGlobal } from './helpers.ts';

// scan-pipeline.ts loads the detector (yolo.ts), whose two `?url` imports Vite turns into the address of an
// asset. Node has no such import, so here they are answered with an empty address, which only detection reads.
const hooks = registerHooks({
	resolve: (specifier, context, next) =>
		specifier.endsWith('?url')
			? { url: 'data:text/javascript,export default ""', shortCircuit: true }
			: next(specifier, context),
});
const { detectAndRectify, fileToBitmap } = await import('../src/lib/scan-pipeline.ts');
hooks.deregister();

/** A decoded photo, as far as the downscale reads it. */
type Bitmap = { width: number; height: number; close(): void };

/** A photo of this size: a Blob holding its size, which the stand-in below decodes. */
const photo = (width: number, height: number) => new Blob([JSON.stringify({ width, height })]);

/**
 * `createImageBitmap` for sizes only: the photo, or a bitmap, at its own size, or at `resizeWidth` and
 * `resizeHeight`; given only one of the two, the other keeps the shape, as a browser does.
 */
async function createImageBitmap(source: Blob | Bitmap, options: ImageBitmapOptions = {}): Promise<Bitmap> {
	const { width, height } = source instanceof Blob ? JSON.parse(await source.text()) : source;
	const { resizeWidth: w, resizeHeight: h } = options;
	return {
		width: w ?? (h === undefined ? width : Math.round((width * h) / height)),
		height: h ?? (w === undefined ? height : Math.round((height * w) / width)),
		close() {},
	};
}

// Phase 5: "Photos are downscaled to 2048 px on the long side before detection so 48 MP shots stay within
// mobile canvas limits"; scan-pipeline.ts: the longest side "a photo is reduced to".
test('a photo is downscaled to 2048 px on its long side, keeping its shape; one no longer than that keeps its size', async () => {
	const decoded = (width: number, height: number) =>
		withGlobal('createImageBitmap', createImageBitmap, async () => {
			const bitmap = await fileToBitmap(photo(width, height));
			return [bitmap.width, bitmap.height];
		});
	// A 48 MP photo either way up, and a 16:9 one.
	assert.deepEqual(await decoded(8064, 6048), [2048, 1536]);
	assert.deepEqual(await decoded(6048, 8064), [1536, 2048]);
	assert.deepEqual(await decoded(4000, 2250), [2048, 1152]);
	// One a little over the limit is reduced as well.
	assert.deepEqual(await decoded(2560, 1440), [2048, 1152]);
	// Reduced, never enlarged.
	assert.deepEqual(await decoded(2048, 1536), [2048, 1536]);
	assert.deepEqual(await decoded(1600, 1200), [1600, 1200]);
});

// Phase 6, open decision 30: one photo is one card; a photo in which more than one card is found is not taken.
// scan-pipeline.ts: nothing of a photo that is not taken is cut out.
test('a photo in which several cards are found, or none, is not cut out: only how many were found is given', async () => {
	const box: OrientedBox = {
		cx: 32,
		cy: 44,
		width: 63,
		height: 88,
		angle: 0,
		confidence: 0.9,
		corners: [
			[0, 0],
			[63, 0],
			[63, 88],
			[0, 88],
		],
	};
	const found = (n: number) => async () => Array.from({ length: n }, () => box);
	const photo = {} as ImageBitmap;

	// A card is cut out by rectify.ts, which needs the browser's image and canvas elements; Node has none, so a
	// card cut out here would make the call fail.
	assert.deepEqual(await detectAndRectify(photo, found(3)), { found: 3, card: null });
	assert.deepEqual(await detectAndRectify(photo, found(2)), { found: 2, card: null });
	assert.deepEqual(await detectAndRectify(photo, found(0)), { found: 0, card: null });
});
