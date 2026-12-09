import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../src/errors.ts';
import { assertCardId, isCardId } from '../src/ids.ts';

// A card id doubles as a file name under the scans directory.
test('isCardId accepts 1 to 64 letters, digits, - and _, starting with a letter or digit', () => {
	const valid = ['a', '0', 'A1', 'a_b-c', '3f2b8c1e-7d4a-4c1b-9e2f-0a1b2c3d4e5f', 'a'.repeat(64)];
	for (const id of valid) assert.equal(isCardId(id), true, JSON.stringify(id));

	const invalid: unknown[] = [
		'',
		'a'.repeat(65),
		'a.b',
		'a/b',
		'abc/../x',
		'a\\b',
		'-abc',
		'_abc',
		'a b',
		'abc\n',
		5,
		123,
		null,
		undefined,
	];
	for (const id of invalid) assert.equal(isCardId(id), false, JSON.stringify(id));
});

test('assertCardId returns a valid id and throws a 400 that names the field', () => {
	assert.equal(assertCardId('ok'), 'ok');
	assert.throws(
		() => assertCardId('a.b'),
		(e: unknown) => e instanceof HttpError && e.status === 400 && e.message === 'Invalid card_id',
	);
	assert.throws(
		() => assertCardId('a.b', 'id'),
		(e: unknown) => e instanceof HttpError && e.status === 400 && e.message === 'Invalid id',
	);
	assert.throws(
		() => assertCardId(undefined),
		(e: unknown) => e instanceof HttpError && e.status === 400,
	);
});
