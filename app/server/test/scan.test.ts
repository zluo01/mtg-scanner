import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import { ImageStore } from '../src/images.ts';
import { Library } from '../src/library.ts';
import {
	AMBIGUOUS_THRESHOLD,
	addScannedCard,
	CONFIDENT_THRESHOLD,
	classifyConfidence,
	identifyScan,
} from '../src/scan.ts';
import { FAKE_JPEG, fixedIdentifier, meta, stores } from './helpers.ts';

test('classifyConfidence thresholds are inclusive', () => {
	assert.equal(classifyConfidence(0.95), 'CONFIDENT');
	assert.equal(classifyConfidence(CONFIDENT_THRESHOLD), 'CONFIDENT');
	assert.equal(classifyConfidence(0.5), 'AMBIGUOUS');
	assert.equal(classifyConfidence(AMBIGUOUS_THRESHOLD), 'AMBIGUOUS');
	assert.equal(classifyConfidence(0.39), 'NO_MATCH');
	assert.equal(classifyConfidence(0), 'NO_MATCH');
});

test('classifyConfidence: 0.70 and above is CONFIDENT, 0.40 and above AMBIGUOUS', () => {
	// Literal scores, so the documented thresholds themselves are pinned.
	assert.equal(classifyConfidence(0.7), 'CONFIDENT');
	assert.equal(classifyConfidence(0.69), 'AMBIGUOUS');
	assert.equal(classifyConfidence(0.4), 'AMBIGUOUS');
	assert.equal(classifyConfidence(0.39), 'NO_MATCH');
});

// `identifyScan` is given no store, so "nothing is stored" cannot be shown
// here; app.test.ts asserts it on `POST /api/identify` (no row, no photo).
test('identifyScan reports the top hit and every candidate', async () => {
	const confident = await identifyScan(fixedIdentifier([{ card: meta(), similarity: 0.95 }]), FAKE_JPEG);
	assert.deepEqual(
		{ confidence: confident.confidence, similarity: confident.similarity, n: confident.candidates.length },
		{ confidence: 'CONFIDENT', similarity: 0.95, n: 1 },
	);
	assert.equal(confident.candidates[0]?.name, 'Lightning Bolt');

	const ambiguous = await identifyScan(
		fixedIdentifier([
			{ card: meta({ scryfall_id: 'a', name: 'Card A' }), similarity: 0.55 },
			{ card: meta({ scryfall_id: 'b', name: 'Card B' }), similarity: 0.5 },
			{ card: meta({ scryfall_id: 'c', name: 'Card C' }), similarity: 0.45 },
		]),
		FAKE_JPEG,
	);
	assert.equal(ambiguous.confidence, 'AMBIGUOUS');
	assert.deepEqual(
		ambiguous.candidates.map((c) => c.scryfall_id),
		['a', 'b', 'c'],
	);

	const weak = await identifyScan(
		fixedIdentifier([{ card: meta({ name: 'Low' }), similarity: 0.3 }]),
		FAKE_JPEG,
	);
	assert.equal(weak.confidence, 'NO_MATCH');
	assert.equal(weak.candidates[0]?.name, 'Low', 'weak hits are still offered');

	const nothing = await identifyScan(fixedIdentifier([]), FAKE_JPEG);
	assert.deepEqual(nothing, { confidence: 'NO_MATCH', similarity: 0, candidates: [] });
});

test('identifyScan offers the five best hits, each with its public fields only', async () => {
	// Only the best hit is CONFIDENT (0.70 or more): any other hit, their mean or their median would
	// make the scan AMBIGUOUS, so only the best one gives it its similarity and confidence.
	const hits = [0.9, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35].map((similarity, i) => ({
		card: meta({ scryfall_id: `hit-${i}`, name: `Card ${i}`, filename: `hit-${i}.jpg` }),
		similarity,
	}));
	const found = await identifyScan(fixedIdentifier(hits), FAKE_JPEG);
	assert.equal(found.similarity, 0.9, 'the best hit');
	assert.equal(found.confidence, 'CONFIDENT', 'from the best hit');
	assert.deepEqual(
		found.candidates.map((c) => c.scryfall_id),
		['hit-0', 'hit-1', 'hit-2', 'hit-3', 'hit-4'],
	);
	assert.deepEqual(found.candidates[0], {
		scryfall_id: 'hit-0',
		name: 'Card 0',
		set_code: 'm11',
		collector_number: '146',
		artist: 'Christopher Rush',
		similarity: 0.9,
	});
});

test('addScannedCard writes the confirmed printing with its photo, from the index', async () => {
	const s = await stores();
	try {
		const res = await addScannedCard(s, {
			cardId: 'new-1',
			scryfallId: 'sf-bolt',
			foil: true,
			image: FAKE_JPEG,
		});
		assert.equal(res.merged, false);
		assert.equal(res.card.card_id, 'new-1');
		assert.equal(res.card.name, 'Lightning Bolt');
		assert.equal(res.card.set_code, 'm11');
		assert.equal(res.card.foil, true);
		assert.equal(s.images.has('new-1'), true);
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('new-1'))), FAKE_JPEG);

		// A printing the index does not hold is refused, and neither a row nor a photo is left.
		await assert.rejects(
			addScannedCard(s, { cardId: 'x', scryfallId: 'sf-nope', foil: false, image: FAKE_JPEG }),
			(e: unknown) =>
				e instanceof HTTPException && e.status === 400 && e.message === 'Unknown printing sf-nope',
		);
		assert.equal(existsSync(s.images.pathFor('x')), false);
		await assert.rejects(
			addScannedCard(s, { cardId: 'new-1', scryfallId: 'sf-bolt', foil: false, image: FAKE_JPEG }),
			(e: unknown) => e instanceof HTTPException && e.status === 409,
		);
		assert.equal(s.cards.count(), 1);
	} finally {
		await s.cleanup();
	}
});

test('a scan of a printing already owned folds into it; foil is a different card', async () => {
	const s = await stores();
	try {
		s.cards.insert({
			card_id: 'existing',
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: false,
			count: 3,
			created_at: '2020-01-01T00:00:00.000Z',
		});
		const dup = await addScannedCard(s, {
			cardId: 'dup',
			scryfallId: 'sf-bolt',
			foil: false,
			image: FAKE_JPEG,
		});
		assert.equal(dup.merged, true);
		assert.equal(dup.card.card_id, 'existing');
		assert.equal(dup.card.count, 4);
		assert.ok(dup.card.created_at > '2020-01-01T00:00:00.000Z', 'newest added date');
		assert.equal(s.images.has('existing'), true, 'the imported card gained the scan photo');
		assert.equal(s.cards.get('dup'), null);
		assert.equal(s.cards.count(), 1);

		const foil = await addScannedCard(s, {
			cardId: 'foil',
			scryfallId: 'sf-bolt',
			foil: true,
			image: FAKE_JPEG,
		});
		assert.equal(foil.merged, false);
		assert.equal(foil.card.card_id, 'foil');
		assert.equal(s.cards.count(), 2);
	} finally {
		await s.cleanup();
	}
});

test('adds no row when the photo cannot be written', async () => {
	const s = await stores();
	try {
		const failing = new (class extends ImageStore {
			override async write(): Promise<void> {
				throw new Error('disk full');
			}
		})(s.images.dir);
		await assert.rejects(
			addScannedCard(
				{ library: new Library(s.cards, failing), catalog: s.catalog },
				{ cardId: 'rb', scryfallId: 'sf-bolt', foil: false, image: FAKE_JPEG },
			),
			/disk full/,
		);
		assert.equal(s.cards.get('rb'), null);
	} finally {
		await s.cleanup();
	}
});
