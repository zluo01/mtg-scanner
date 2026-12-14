import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import { fromWorkerFailure, toWorkerFailure } from '../src/errors.ts';

// An error does not cross between threads as its own class: the scan worker and the find worker send what it
// says, and the server's thread makes a refusal a refusal again (Phase 5, Experiment 12).
test('an error sent by a worker thread comes back with its message and stack, and a refusal with its status', () => {
	const refusal = new HTTPException(400, { message: 'The image could not be read' });
	const back = fromWorkerFailure(structuredClone(toWorkerFailure(refusal)));
	assert.ok(back instanceof HTTPException, 'a refusal again');
	assert.deepEqual(
		[back.status, back.message, back.stack],
		[400, 'The image could not be read', refusal.stack],
	);

	const fault = new Error('Detector returned no output');
	const failed = fromWorkerFailure(structuredClone(toWorkerFailure(fault)));
	assert.ok(!(failed instanceof HTTPException), 'a fault stays a fault, which the server answers with 500');
	assert.deepEqual([failed.message, failed.stack], ['Detector returned no output', fault.stack]);

	// Something thrown that is not an Error has no stack to carry; the error made of it keeps its own.
	const thrown = fromWorkerFailure(structuredClone(toWorkerFailure({ message: 'no stack' })));
	assert.equal(thrown.message, 'no stack');
	assert.match(thrown.stack ?? '', /^Error: no stack/);
});
