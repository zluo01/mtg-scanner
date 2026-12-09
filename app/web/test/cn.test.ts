import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cn } from '../src/lib/cn.ts';

test('cn joins class names with a space and skips falsy parts', () => {
	assert.equal(cn('a', false, null, undefined, '', 'b c'), 'a b c');
	assert.equal(cn(), '');
});
