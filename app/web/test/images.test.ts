import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scryfallImageUrl, userImageUrl } from '../src/lib/images.ts';

test('scryfallImageUrl files the front face under the first two characters of the id', () => {
	const id = '0a1b2c3d-aaaa-bbbb-cccc-ddddeeeeffff';
	assert.equal(scryfallImageUrl(id), `https://cards.scryfall.io/normal/front/0/a/${id}.jpg`);
	assert.equal(scryfallImageUrl(id, 'small'), `https://cards.scryfall.io/small/front/0/a/${id}.jpg`);
});

test('userImageUrl carries updated_at so a replaced photo is fetched again', () => {
	assert.equal(
		userImageUrl({ card_id: 'abc-123', updated_at: '2026-01-02T03:04:05.678Z' }),
		'/scans/abc-123.jpg?v=2026-01-02T03%3A04%3A05.678Z',
	);
});
