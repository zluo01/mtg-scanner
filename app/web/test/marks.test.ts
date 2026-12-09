import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markPainted } from '../src/lib/marks.ts';

/** The performance check's end marks: set after the next frame, never before it or inside it. */

test('an end mark is set only by a task after the next frame, not before it or in it', async () => {
	const frames: FrameRequestCallback[] = [];
	const real = globalThis.requestAnimationFrame;
	globalThis.requestAnimationFrame = (callback) => frames.push(callback);
	const task = () => new Promise((resolve) => setTimeout(resolve, 0));
	const set = () => performance.getEntriesByName('test:shown', 'mark').length;
	try {
		performance.clearMarks('test:shown');
		markPainted('test:shown');
		await task();
		assert.equal(set(), 0, 'not before the frame');
		// Queued before the frame: it runs after every microtask the frame callback queues, and before a timer
		// the callback queues.
		const inFrame = task();
		frames.shift()!(performance.now());
		await inFrame;
		assert.equal(set(), 0, 'not in the frame');
		await task();
		assert.equal(set(), 1, 'after it');
	} finally {
		globalThis.requestAnimationFrame = real;
		performance.clearMarks('test:shown');
	}
});
