/**
 * Finding the card in a photo (`findCard`, find.ts), with the detector's run stood in for: the photo decoded,
 * letterboxed into the detector's square, the box it gives taken back into the photo's pixels, and the card cut
 * out the right way up; of a photo with none or several, only how many.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import sharp from 'sharp';
import { type Detect, findCard } from '../src/find.ts';

type Rgb = [r: number, g: number, b: number];
const GROUND: Rgb = [50, 50, 50];
const RED: Rgb = [200, 0, 0];
const BLUE: Rgb = [0, 0, 200];

/**
 * A 1000 x 750 PNG of a dark ground with a card on it, from (300, 200) to (620, 648): its top half red, its
 * bottom half blue.
 */
async function photoOfACard(): Promise<Uint8Array> {
	const [width, height] = [1000, 750];
	const raw = Buffer.alloc(width * height * 3);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const onCard = x >= 300 && x < 620 && y >= 200 && y < 648;
			raw.set(onCard ? (y < 424 ? RED : BLUE) : GROUND, (y * width + x) * 3);
		}
	}
	return sharp(raw, { raw: { width, height, channels: 3 } })
		.png()
		.toBuffer();
}

/**
 * The detector stood in for: it answers these boxes (in the 640 square: `[cx, cy, w, h, conf]`, upright) as the
 * end-to-end rows of the trained model, and keeps the input it was given.
 */
function detecting(boxes: number[][]): Detect & { inputs: Float32Array[] } {
	const inputs: Float32Array[] = [];
	const detect = async (input: Float32Array) => {
		inputs.push(input);
		return { data: Float32Array.from(boxes.flatMap((b) => [...b, 0, 0])), dims: [1, boxes.length, 7] };
	};
	return Object.assign(detect, { inputs });
}

/** The card in the 640 square: the photo is scaled by 0.64 (1000 px to 640) and centred, 80 px from the top. */
const CARD = [460 * 0.64, 424 * 0.64 + 80, 320 * 0.64, 448 * 0.64, 0.9];

/** The colour of a pixel of a decoded image. */
async function colourAt(jpeg: Uint8Array, x: number, y: number) {
	const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
	const at = (y * info.width + x) * info.channels;
	return [data[at]!, data[at + 1]!, data[at + 2]!];
}

const near = (actual: number[], expected: Rgb, what: string) =>
	assert.ok(
		actual.every((v, i) => Math.abs(v - expected[i]!) <= 12),
		`${what}: ${actual} is not ${expected}`,
	);

test('a photo of one card: the detector is given the photo letterboxed into its grey square, and the card it finds is cut out to 488x680 the right way up', async () => {
	const detect = detecting([CARD]);
	const { found, jpeg } = await findCard(await photoOfACard(), detect);

	assert.equal(found, 1);
	assert.ok(jpeg);
	const { width, height, format } = await sharp(jpeg).metadata();
	assert.deepEqual([format, width, height], ['jpeg', 488, 680]);
	near(await colourAt(jpeg, 244, 150), RED, 'the top of the card');
	near(await colourAt(jpeg, 244, 530), BLUE, 'the bottom of the card');
	near(await colourAt(jpeg, 10, 10), RED, 'its top left corner');
	near(await colourAt(jpeg, 477, 669), BLUE, 'its bottom right corner');

	// The input: three planes of the 640 square, the grey border above and below the photo, the photo in it.
	const [input] = detect.inputs;
	assert.equal(input!.length, 3 * 640 * 640);
	const plane = 640 * 640;
	const pixel = (x: number, y: number) =>
		[0, 1, 2].map((c) => Math.round(input![c * plane + y * 640 + x]! * 255));
	assert.deepEqual(pixel(320, 10), [114, 114, 114], 'the border');
	assert.deepEqual(pixel(320, 630), [114, 114, 114], 'the border');
	near(pixel(10, 320), GROUND, 'the ground');
	near(pixel(294, 250), RED, 'the card');
});

// Phase 6, open decision 30: one photo is one card; nothing of a photo in which several cards are found, or
// none, is cut out.
test('a photo in which several cards are found, or none, is not cut out: only how many were found is given', async () => {
	const photo = await photoOfACard();
	const elsewhere = [100, 300, 100, 140, 0.8];
	assert.deepEqual(await findCard(photo, detecting([CARD, elsewhere])), { found: 2, jpeg: null });
	assert.deepEqual(await findCard(photo, detecting([])), { found: 0, jpeg: null });
	// A box below the detector's confidence threshold (0.35) is not a card.
	assert.deepEqual(await findCard(photo, detecting([[...CARD.slice(0, 4), 0.2]])), { found: 0, jpeg: null });
});

test('bytes that are not a photo are refused, 400 "The image could not be read", and the detector is not run', async () => {
	const detect = detecting([CARD]);
	await assert.rejects(
		findCard(new TextEncoder().encode('This is a note, not a photo of a card.'), detect),
		(err) =>
			err instanceof HTTPException && err.status === 400 && err.message === 'The image could not be read',
	);
	assert.equal(detect.inputs.length, 0);
});
