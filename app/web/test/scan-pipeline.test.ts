import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileToBitmap } from '../src/lib/scan-pipeline.ts';
import { withGlobal } from './helpers.ts';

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

// Phase 5: "Photos are downscaled to 2048 px on the long side before they are sent, so that 48 MP shots stay
// within mobile canvas limits"; scan-pipeline.ts: the longest side "a photo is reduced to".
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
