import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyHomography, computeHomography, invert3, type Quad } from '../src/lib/rectify.ts';

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

test('homography maps each source corner onto its destination corner', () => {
	const src: Quad = [
		[120, 80],
		[610, 110],
		[590, 790],
		[100, 760],
	];
	const dst: Quad = [
		[0, 0],
		[487, 0],
		[487, 679],
		[0, 679],
	];
	const H = computeHomography(src, dst);
	for (let i = 0; i < 4; i++) {
		const [u, v] = applyHomography(H, src[i]![0], src[i]![1]);
		assert.ok(close(u, dst[i]![0], 1e-6) && close(v, dst[i]![1], 1e-6), `corner ${i}: ${u},${v}`);
	}
	const Hinv = invert3(H);
	const [x, y] = applyHomography(Hinv, 100, 200);
	const [u, v] = applyHomography(H, x, y);
	assert.ok(close(u, 100) && close(v, 200));
});

test('degenerate corners are rejected', () => {
	const line: Quad = [
		[0, 0],
		[1, 1],
		[2, 2],
		[3, 3],
	];
	assert.throws(() => computeHomography(line, line), /Degenerate corners/);
	const cardRect: Quad = [
		[0, 0],
		[487, 0],
		[487, 679],
		[0, 679],
	];
	assert.throws(() => computeHomography(line, cardRect), /Degenerate corners/);
	const twoCornersInOnePlace: Quad = [
		[10, 10],
		[10, 10],
		[300, 400],
		[10, 400],
	];
	assert.throws(() => computeHomography(twoCornersInOnePlace, cardRect), /Degenerate corners/);
});

test('invert3 rejects a singular matrix, which three corners in a line can produce', () => {
	assert.throws(() => invert3([0, 0, 0, 0, 0, 0, 0, 0, 0]), /Singular homography/);
	assert.throws(
		() => invert3([1, 2, 3, 2, 4, 6, 0, 0, 1]),
		/Singular homography/,
		'second row is twice the first',
	);

	// The first three corners sit on one line. The solve goes through; the inverse must not.
	const threeInLine: Quad = [
		[100, 400],
		[300, 300],
		[500, 200],
		[200, 100],
	];
	const cardRect: Quad = [
		[0, 0],
		[487, 0],
		[487, 679],
		[0, 679],
	];
	const H = computeHomography(threeInLine, cardRect);
	assert.throws(() => invert3(H), /Singular homography/);
});
