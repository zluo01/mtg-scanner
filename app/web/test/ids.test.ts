import assert from 'node:assert/strict';
import { test } from 'node:test';
// The server's own card_id rule (ids double as file names), not a copy of it.
import { isCardId } from '../../server/src/ids.ts';
import { newCardId, uuidFromRandomValues } from '../src/lib/ids.ts';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Run `fn` with one property of the global `crypto` replaced, then put the original back. */
function withCrypto<T>(name: 'randomUUID' | 'getRandomValues', value: unknown, fn: () => T): T {
	const own = Object.getOwnPropertyDescriptor(crypto, name);
	Object.defineProperty(crypto, name, { value, configurable: true });
	try {
		return fn();
	} finally {
		if (own) Object.defineProperty(crypto, name, own);
		else Reflect.deleteProperty(crypto, name);
	}
}

test('fallback produces well-formed, unique v4 UUIDs', () => {
	const ids = new Set(Array.from({ length: 500 }, () => uuidFromRandomValues()));
	assert.equal(ids.size, 500);
	for (const id of ids) {
		assert.match(id, V4);
		assert.ok(isCardId(id), `the server accepts ${id}`);
	}
});

test('fallback sets only the version and variant bits', () => {
	const filledWith = (byte: number) =>
		withCrypto(
			'getRandomValues',
			(bytes: Uint8Array) => bytes.fill(byte),
			() => uuidFromRandomValues(),
		);
	assert.equal(filledWith(0xff), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
	assert.equal(filledWith(0x00), '00000000-0000-4000-8000-000000000000');
});

test('newCardId works whether or not crypto.randomUUID exists', () => {
	const native = newCardId();
	assert.match(native, V4);
	assert.ok(isCardId(native), 'the server accepts an id from crypto.randomUUID');
	// Where the API exists, it is the one used.
	assert.equal(
		withCrypto(
			'randomUUID',
			() => 'sentinel',
			() => newCardId(),
		),
		'sentinel',
	);
	// Simulate an insecure context (plain http on a LAN), where the API is absent.
	const fallback = withCrypto('randomUUID', undefined, () => newCardId());
	assert.match(fallback, V4);
	assert.ok(isCardId(fallback), 'the server accepts an id from the fallback');
});
