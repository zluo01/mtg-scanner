import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { keyboardRose, modalFit, SHEET_SHARE, sheetFit } from '../src/lib/sheet-fit.ts';

test('no keyboard: sheet on the bottom edge, 92% tall', () => {
	assert.deepEqual(sheetFit(932, { height: 932, offsetTop: 0 }), { bottom: 0, maxHeight: 857 });
});

test('keyboard up: anchored above it and capped to what is visible', () => {
	assert.deepEqual(sheetFit(932, { height: 560, offsetTop: 0 }), { bottom: 372, maxHeight: 515 });
});

test('page panned by the browser: the pan is taken off the bottom offset', () => {
	assert.deepEqual(sheetFit(932, { height: 560, offsetTop: 100 }), { bottom: 272, maxHeight: 515 });
	assert.equal(sheetFit(932, { height: 932, offsetTop: 50 }).bottom, 0, 'never below the edge');
});

test('fractional viewport sizes come out as whole pixels', () => {
	// 932.5 - (0.3 + 559.6) = 372.6 and 559.6 * 0.92 = 514.832
	assert.deepEqual(sheetFit(932.5, { height: 559.6, offsetTop: 0.3 }), { bottom: 373, maxHeight: 515 });
});

test('centred sheet, keyboard up: placed in the visible band above the keyboard', () => {
	// The tablet (1376 px tall) with the keyboard simulated as in Phase 5: 806 px left visible.
	assert.deepEqual(modalFit(1376, { height: 806, offsetTop: 0, scale: 1 }), {
		top: 0,
		bottom: 570,
		height: 806,
	});
});

test('centred sheet, page panned by the browser: the band starts where the visible area does', () => {
	assert.deepEqual(modalFit(1376, { height: 806, offsetTop: 100, scale: 1 }), {
		top: 100,
		bottom: 470,
		height: 806,
	});
});

test('centred sheet, page pinch-zoomed: the sheet stays where it is', () => {
	// 1080p zoomed to twice the size: half the height is visible, as with a keyboard, but it is a zoom.
	assert.equal(modalFit(1080, { height: 540, offsetTop: 0, scale: 2 }), null);
});

test('keyboard coming up: the field being typed in is to be brought back into sight', () => {
	assert.equal(keyboardRose(1376, { height: 806, offsetTop: 0, scale: 1 }), true);
});

test('a pinch-zoom, the keyboard going away, or no change of height: the field is left where it is', () => {
	assert.equal(
		keyboardRose(1080, { height: 540, offsetTop: 0, scale: 2 }),
		false,
		'zoomed to twice the size',
	);
	assert.equal(keyboardRose(806, { height: 1376, offsetTop: 0, scale: 1 }), false, 'the keyboard has gone');
	assert.equal(
		keyboardRose(1376, { height: 1376, offsetTop: 0, scale: 1 }),
		false,
		'the window only made wider',
	);
});

test('SHEET_SHARE is the default sheet height in the stylesheet', () => {
	const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
	assert.ok(
		css.includes(`var(--sheet-max, ${SHEET_SHARE * 100}dvh)`),
		`styles.css should default --sheet-max to ${SHEET_SHARE * 100}dvh`,
	);
});
