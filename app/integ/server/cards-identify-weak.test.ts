import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import sharp from 'sharp';
import { TRAINING } from '../harness/config.ts';
import { generatedIndex, newDataDir, request, startServer } from '../harness/server.ts';

// The real index matches every image above 0.70 (one damaged reference, prm 105726, scores high
// against anything plain), so a weak match is made against five printings of it: the real model and
// vectors, on an index that lacks the card photographed, as an index older than a card's set does.
const FIVE = ['zen 21', 'neo 172', 'me2 199', 'blb 280', '10e 100'];
let small: Promise<string> | undefined;
const smallIndex = () => {
	small ??= generatedIndex({ printings: FIVE });
	return small;
};

const identify = async (t: TestContext, jpeg: Uint8Array) => {
	const server = await startServer(t, { dataDir: newDataDir({ index: await smallIndex() }) });
	return request(server, '/api/identify', {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: new Uint8Array(jpeg),
	});
};

test('2a.cards.identify.ambiguous: a best hit between 0.40 and 0.70 answers 200 AMBIGUOUS with five candidates', async (t) => {
	// A blurred photo of a card the index does not hold.
	const titan = fs.readFileSync(path.join(TRAINING, '_data/scryfall/images/m11-146.jpg'));
	const blurred = await sharp(titan).blur(8).jpeg().toBuffer();

	const reply = await identify(t, blurred);

	assert.equal(reply.status, 200);
	const { similarity, confidence, candidates } = reply.body;
	assert.ok(similarity >= 0.4 && similarity < 0.7, `the state: a weak best hit, ${similarity}`);
	assert.equal(similarity, candidates[0].similarity, 'the similarity of the best hit');
	assert.equal(confidence, 'AMBIGUOUS');
	assert.equal(candidates.length, 5);
});

test('2a.cards.identify.no-match: a best hit below 0.40 answers 200 NO_MATCH, with the candidates still present', async (t) => {
	// A plain grey image: nothing like a card.
	const grey = await sharp({ create: { width: 488, height: 680, channels: 3, background: '#808080' } })
		.jpeg()
		.toBuffer();

	const reply = await identify(t, grey);

	assert.equal(reply.status, 200);
	const { similarity, confidence, candidates } = reply.body;
	assert.ok(similarity < 0.4, `the state: no match, ${similarity}`);
	assert.equal(confidence, 'NO_MATCH');
	// app/shared/api.ts, IdentifyResponse: the top hits are "present for every confidence level".
	assert.equal(candidates.length, 5);
	assert.equal(similarity, candidates[0].similarity, 'the similarity of the best hit');
});
