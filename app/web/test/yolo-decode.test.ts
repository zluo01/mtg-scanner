import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from 'node:util';
import {
	boxCorners,
	boxIoU,
	decodeOutput,
	nms,
	normalizePortrait,
	type RawDetection,
} from '../src/lib/yolo-decode.ts';

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

test('decodes end-to-end [1, N, 7] rows and drops weak/invalid ones', () => {
	// rows: cx, cy, w, h, conf, cls, angle
	const rows = [
		[323, 322, 244, 340, 0.71, 0, -0.347],
		[322, 321, 244, 340, 0.42, 0, -0.349],
		[544, 94, 138, 186, 0.0, 0, -0.378],
		[700, 10, 20, 30, 0.9, 0, 0.1], // cx outside the 640 letterbox
		[10, 10, 0.5, 30, 0.9, 0, 0.1], // degenerate width
	].flat();
	const dets = decodeOutput(rows, [1, 5, 7], 640, 0.25);
	assert.equal(dets.length, 2);
	assert.deepEqual(dets[0], { cx: 323, cy: 322, w: 244, h: 340, angle: -0.347, conf: 0.71 });
});

test('decodes raw [1, 6, N] channel layout', () => {
	const N = 3;
	// Every channel has its own values, so a field read from the wrong channel shows.
	const ch = {
		cx: [100, 200, 300],
		cy: [110, 210, 310],
		w: [50, 60, 70],
		h: [80, 90, 100],
		conf: [0.9, 0.1, 0.5],
		angle: [0.1, 0.2, 0.3],
	};
	const data = [...ch.cx, ...ch.cy, ...ch.w, ...ch.h, ...ch.conf, ...ch.angle];
	const dets = decodeOutput(data, [1, 6, N], 640, 0.25);
	assert.deepEqual(
		dets.map((d) => d.cx),
		[100, 300],
	);
	assert.equal(dets[1]!.angle, 0.3);
	assert.deepEqual(dets, [
		{ cx: 100, cy: 110, w: 50, h: 80, angle: 0.1, conf: 0.9 },
		{ cx: 300, cy: 310, w: 70, h: 100, angle: 0.3, conf: 0.5 },
	]);
});

test('rejects unknown layouts', () => {
	assert.throws(() => decodeOutput([], [1, 5, 5], 640, 0.25));
	assert.throws(() => decodeOutput([], [2, 6, 10], 640, 0.25));
});

test('names the dims it cannot read; [1, 6, 7] is six end-to-end rows; no rows is no detections', () => {
	assert.throws(() => decodeOutput([], [1, 300], 640, 0.25), /Unexpected detector output dims \[1,300\]/);
	assert.throws(() => decodeOutput([], [1, 6], 640, 0.25), /Unexpected detector output dims \[1,6\]/);
	assert.throws(() => decodeOutput([], [1, 6, 7, 1], 640, 0.25), /Unexpected detector output dims/);
	assert.throws(() => decodeOutput([], [1, 5, 5], 640, 0.25), /Unsupported detector output layout \[1,5,5\]/);
	assert.deepEqual(decodeOutput([], [1, 0, 7], 640, 0.25), []);
	// Six rows of seven: both layouts fit the dims, and the end-to-end one wins.
	const rows = [10, 20, 30, 40, 50, 60].map((cx) => [cx, 100, 50, 70, 0.9, 0, 0.1]);
	assert.deepEqual(
		decodeOutput(rows.flat(), [1, 6, 7], 640, 0.25).map((d) => d.cx),
		[10, 20, 30, 40, 50, 60],
	);
});

test('a row is kept only if it is finite, at or above the threshold, inside the letterbox and larger than one pixel', () => {
	// One [1, 1, 7] row, good except for the field under test.
	const good = { cx: 100, cy: 100, w: 50, h: 70, conf: 0.9, angle: 0.1 };
	const kept = (change: Partial<typeof good>) => {
		const r = { ...good, ...change };
		return decodeOutput([r.cx, r.cy, r.w, r.h, r.conf, 0, r.angle], [1, 1, 7], 640, 0.25).length;
	};
	assert.equal(kept({}), 1, 'the unchanged row');
	const dropped: Partial<typeof good>[] = [
		{ conf: Number.NaN },
		{ angle: Number.NaN },
		{ w: Number.POSITIVE_INFINITY },
		{ cx: Number.NaN },
		{ cx: 640.01 },
		{ cx: -0.01 },
		{ cy: 640.01 },
		{ cy: -1 },
		{ w: 1 },
		{ h: 1 },
	];
	for (const change of dropped) assert.equal(kept(change), 0, `should be dropped: ${inspect(change)}`);
	const boundaries: Partial<typeof good>[] = [
		{ conf: 0.25 },
		{ cx: 0 },
		{ cx: 640 },
		{ cy: 0 },
		{ cy: 640 },
		{ w: 1.01 },
	];
	for (const change of boundaries) assert.equal(kept(change), 1, `should be kept: ${inspect(change)}`);
});

test('boxIoU is the IoU of the upright envelopes of the two boxes', () => {
	const b: RawDetection = { cx: 100, cy: 100, w: 50, h: 70, angle: 0, conf: 0.5 };
	assert.equal(boxIoU(b, b), 1);
	// The same rectangle written the other way round: its envelope must follow the angle.
	assert.ok(close(boxIoU(b, { ...b, w: 70, h: 50, angle: Math.PI / 2 }), 1, 1e-9));
	// Shifted by half its width: 25x70 shared, 75x70 covered.
	assert.ok(close(boxIoU(b, { ...b, cx: 125 }), 1 / 3, 1e-12));
	// Shifted down by half its height: 50x35 shared, 50x105 covered.
	assert.ok(close(boxIoU(b, { ...b, cy: 135 }), 1 / 3, 1e-12));
	assert.equal(boxIoU(b, { ...b, cx: 150 }), 0, 'touching edges do not overlap');
	// The envelope does not depend on which way the box is tilted.
	assert.equal(boxIoU(b, { ...b, cx: 125, angle: -0.3 }), boxIoU(b, { ...b, cx: 125, angle: 0.3 }));
	// A 10x10 square stood on a corner has an envelope of side 10·√2, area 200. It lies inside an upright
	// 20x20 box, area 400, at the same centre. The square is turned past a right angle, where the cosine
	// is negative.
	const onCorner: RawDetection = { ...b, w: 10, h: 10, angle: (3 * Math.PI) / 4 };
	assert.ok(close(boxIoU({ ...b, w: 20, h: 20 }, onCorner), 0.5, 1e-12));
	const empty: RawDetection = { ...b, w: 0, h: 0 };
	assert.equal(boxIoU(empty, empty), 0, 'two zero-size boxes');
});

test('nms keeps a box whose overlap equals the threshold and leaves its input alone', () => {
	const b: RawDetection = { cx: 100, cy: 100, w: 50, h: 70, angle: 0, conf: 0.5 };
	const strong: RawDetection = { ...b, conf: 0.9 };
	const weak: RawDetection = { ...b, cx: 125, conf: 0.5 };
	const input = [weak, strong];
	assert.equal(nms(input, boxIoU(strong, weak)).length, 2, 'only overlaps above the threshold are dropped');
	assert.deepEqual(nms(input, 0.33), [strong]);
	assert.deepEqual(input, [weak, strong], 'the argument is not reordered');
	assert.deepEqual(nms([], 0.5), []);
});

test('nms keeps the strongest of overlapping boxes', () => {
	const a: RawDetection = { cx: 100, cy: 100, w: 50, h: 70, angle: 0, conf: 0.9 };
	const b: RawDetection = { cx: 102, cy: 101, w: 50, h: 70, angle: 0.02, conf: 0.5 };
	const c: RawDetection = { cx: 300, cy: 300, w: 50, h: 70, angle: 0, conf: 0.7 };
	assert.ok(boxIoU(a, b) > 0.8);
	assert.equal(boxIoU(a, c), 0);
	assert.deepEqual(
		nms([b, c, a], 0.5).map((d) => d.conf),
		[0.9, 0.7],
	);
});

test('normalizePortrait swaps landscape boxes and wraps the angle', () => {
	const landscape = normalizePortrait({ cx: 0, cy: 0, w: 340, h: 244, angle: 1.22, conf: 1 });
	assert.equal(landscape.w, 244);
	assert.equal(landscape.h, 340);
	// 1.22 + π/2 = 2.79 wraps to 2.79 - π = -0.35
	assert.ok(close(landscape.angle, 1.22 + Math.PI / 2 - Math.PI, 1e-9));

	const upright = normalizePortrait({ cx: 0, cy: 0, w: 244, h: 340, angle: -0.347, conf: 1 });
	assert.ok(close(upright.angle, -0.347));

	const flipped = normalizePortrait({ cx: 0, cy: 0, w: 244, h: 340, angle: Math.PI - 0.1, conf: 1 });
	assert.ok(close(flipped.angle, -0.1));
	assert.ok(
		close(normalizePortrait({ cx: 0, cy: 0, w: 1, h: 2, angle: -Math.PI / 2, conf: 1 }).angle, Math.PI / 2),
	);
});

test('normalizePortrait describes the same rectangle and keeps the centre and confidence', () => {
	const square: RawDetection = { cx: 7, cy: 9, w: 10, h: 10, angle: 0.3, conf: 0.4 };
	assert.deepEqual(normalizePortrait(square), square, 'a square is already portrait');
	assert.equal(
		normalizePortrait({ cx: 0, cy: 0, w: 1, h: 2, angle: Math.PI / 2, conf: 1 }).angle,
		Math.PI / 2,
		'the upper end of the range is kept',
	);

	const sortedCorners = (d: RawDetection) =>
		boxCorners(d)
			.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`)
			.sort();
	for (const [w, h, angle] of [
		[340, 244, 1.22],
		[244, 340, 3],
		[300, 100, -2.5],
		[5, 9, 7],
	] as const) {
		const d: RawDetection = { cx: 320, cy: 300, w, h, angle, conf: 0.6 };
		const p = normalizePortrait(d);
		const label = JSON.stringify(d);
		assert.deepEqual(sortedCorners(p), sortedCorners(d), `same corners: ${label}`);
		assert.ok(p.h >= p.w, `portrait: ${label}`);
		assert.ok(p.angle > -Math.PI / 2 && p.angle <= Math.PI / 2, `angle in range: ${label}`);
		assert.deepEqual([p.cx, p.cy, p.conf], [320, 300, 0.6], `centre and confidence: ${label}`);
		assert.deepEqual(normalizePortrait(p), p, `normalising twice changes nothing: ${label}`);
	}
});

test('boxCorners turns a positive angle clockwise on screen', () => {
	// A 2x4 box turned a quarter clockwise (y down): the card's top-left ends up at the right, above the centre.
	const corners = boxCorners({ cx: 0, cy: 0, w: 2, h: 4, angle: Math.PI / 2, conf: 1 });
	assert.deepEqual(
		corners.map(([x, y]) => [Math.round(x), Math.round(y)]),
		[
			[2, -1],
			[2, 1],
			[-2, 1],
			[-2, -1],
		],
	);
});

test('boxCorners returns TL, TR, BR, BL in the card frame', () => {
	const axis = boxCorners({ cx: 100, cy: 200, w: 40, h: 60, angle: 0, conf: 1 });
	assert.deepEqual(axis, [
		[80, 170],
		[120, 170],
		[120, 230],
		[80, 230],
	]);

	// A counter-clockwise tilt (negative angle, y down) moves the top-left
	// corner left and down relative to the upright box; top-right is the
	// highest corner on screen but must NOT be reported as top-left.
	const tilted = boxCorners({ cx: 0, cy: 0, w: 244, h: 340, angle: -0.347, conf: 1 });
	const [tl, tr] = tilted;
	assert.ok(tl![0] < -122 && tl![1] > -170);
	assert.ok(tr![1] < tl![1], 'top-right sits higher than top-left for a CCW tilt');
});
