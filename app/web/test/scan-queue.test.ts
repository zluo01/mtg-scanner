import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Confidence, IdentifyResponse, ScanCandidate } from '@shared/api';
import { addable, type CutOut, counts, createScanQueue, kindOf, type Scan } from '../src/lib/scan-queue.ts';

/** The scanner's queue (Phase 5, the scanner): photos worked on in order, one identify at a time. */

/** A promise the test settles. */
function later<T>() {
	let resolve!: (value: T) => void;
	let reject!: (err: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

/** Let every settled promise's continuation run. */
const turn = () => new Promise((go) => setImmediate(go));

const answer = (confidence: Confidence, name = 'Inferno Titan'): IdentifyResponse => ({
	confidence,
	similarity: confidence === 'CONFIDENT' ? 0.9 : confidence === 'AMBIGUOUS' ? 0.5 : 0.2,
	candidates: [
		{ scryfall_id: `id-${name}`, name, set_code: 'm11', collector_number: '146' } as ScanCandidate,
	],
});

/**
 * A queue whose work the test answers: each photo's cut and each identify waits until the test settles
 * it. It records what was asked, how many of each ran at once at most, and what was let go.
 */
function harness() {
	const cuts: { photo: Blob; done: ReturnType<typeof later<{ found: number; card: CutOut | null }>> }[] = [];
	const asks: { jpeg: Blob; done: ReturnType<typeof later<IdentifyResponse>> }[] = [];
	const released: string[] = [];
	const settled: number[] = [];
	let shown: readonly Scan[] = [];
	const running = { cuts: 0, asks: 0, mostCuts: 0, mostAsks: 0 };
	const queue = createScanQueue({
		cut: async (photo) => {
			running.mostCuts = Math.max(running.mostCuts, ++running.cuts);
			const done = later<{ found: number; card: CutOut | null }>();
			cuts.push({ photo, done });
			try {
				return await done.promise;
			} finally {
				running.cuts--;
			}
		},
		identify: async (jpeg) => {
			running.mostAsks = Math.max(running.mostAsks, ++running.asks);
			const done = later<IdentifyResponse>();
			asks.push({ jpeg, done });
			try {
				return await done.promise;
			} finally {
				running.asks--;
			}
		},
		release: (card) => released.push(card.cardId),
		changed: (list) => {
			shown = list;
		},
		settled: (scan) => settled.push(scan.key),
	});
	const card = (name: string): CutOut => ({
		cardId: name,
		jpeg: new Blob([name]),
		previewUrl: `blob:${name}`,
	});
	return { queue, cuts, asks, released, settled, running, card, shown: () => shown };
}

const photo = (name: string) => new Blob([name]);
const stages = (list: readonly Scan[]) => list.map((s) => s.stage);

test('photos are worked on in the order taken, one found at a time and one identified at a time, the next found while the one before is identified', async () => {
	const h = harness();
	const [a, b, c] = [photo('a'), photo('b'), photo('c')];
	h.queue.take(a, false);
	h.queue.take(b, false);
	h.queue.take(c, false);
	assert.deepEqual(stages(h.shown()), ['finding', 'waiting', 'waiting']);
	assert.equal(h.cuts.length, 1);
	assert.equal(h.cuts[0]!.photo, a, 'the first photo first');

	h.cuts[0]!.done.resolve({ found: 1, card: h.card('a') });
	await turn();
	assert.deepEqual(
		stages(h.shown()),
		['identifying', 'finding', 'waiting'],
		"b's card looked for while a is identified",
	);
	assert.equal(h.cuts[1]!.photo, b);
	assert.equal(h.shown()[0]!.photo, null, "a's photo let go once its card is cut out");

	h.cuts[1]!.done.resolve({ found: 1, card: h.card('b') });
	await turn();
	assert.deepEqual(stages(h.shown()), ['identifying', 'cut', 'finding'], 'b waits: one identify at a time');
	assert.equal(h.asks.length, 1);

	h.asks[0]!.done.resolve(answer('CONFIDENT'));
	await turn();
	assert.deepEqual(stages(h.shown()), ['identified', 'identifying', 'finding']);
	assert.equal(h.asks[1]!.jpeg, h.shown()[1]!.card!.jpeg, "b's cut-out sent");
	h.cuts[2]!.done.resolve({ found: 1, card: h.card('c') });
	await turn();
	h.asks[1]!.done.resolve(answer('CONFIDENT'));
	await turn();
	h.asks[2]!.done.resolve(answer('CONFIDENT'));
	await turn();

	assert.deepEqual(stages(h.shown()), ['identified', 'identified', 'identified']);
	assert.deepEqual(h.settled, [1, 2, 3]);
	assert.deepEqual([h.running.mostCuts, h.running.mostAsks], [1, 1], 'never two at once');
});

test('a photo with no card, or with more than one, is not sent to be identified and its photo is let go', async () => {
	const h = harness();
	h.queue.take(photo('empty'), false);
	h.queue.take(photo('binder'), false);
	h.cuts[0]!.done.resolve({ found: 0, card: null });
	await turn();
	h.cuts[1]!.done.resolve({ found: 3, card: null });
	await turn();
	assert.deepEqual(stages(h.shown()), ['no-card', 'several']);
	assert.deepEqual(
		h.shown().map((s) => [kindOf(s), s.photo]),
		[
			['no-card', null],
			['several', null],
		],
	);
	assert.equal(h.asks.length, 0, 'nothing sent');
});

test("a failed identify is the scan's state; Try again sends the same cut-out again", async () => {
	const h = harness();
	h.queue.take(photo('a'), false);
	h.cuts[0]!.done.resolve({ found: 1, card: h.card('a') });
	await turn();
	h.asks[0]!.done.reject(new Error('Network error. Is the server running?'));
	await turn();
	const [failed] = h.shown();
	assert.deepEqual([failed!.stage, failed!.error], ['failed', 'Network error. Is the server running?']);

	h.queue.retry(failed!.key);
	assert.equal(h.asks.length, 2);
	assert.equal(h.asks[1]!.jpeg, h.asks[0]!.jpeg, 'the same cut-out');
	assert.equal(h.cuts.length, 1, 'its card not looked for again');
	h.asks[1]!.done.resolve(answer('CONFIDENT'));
	await turn();
	assert.equal(kindOf(h.shown()[0]!), 'match');
});

test('a photo that could not be worked on keeps it, and Try again looks for its card again', async () => {
	const h = harness();
	const a = photo('a');
	h.queue.take(a, false);
	h.cuts[0]!.done.reject(new Error('Network error. Is the server running?'));
	await turn();
	assert.equal(h.shown()[0]!.stage, 'failed');
	h.queue.retry(h.shown()[0]!.key);
	assert.equal(h.cuts[1]!.photo, a);
});

test('a scan discarded while it is identified leaves the list at once; its answer is dropped, and the next identify waits for it', async () => {
	const h = harness();
	h.queue.take(photo('a'), false);
	h.queue.take(photo('b'), false);
	h.cuts[0]!.done.resolve({ found: 1, card: h.card('a') });
	await turn();
	h.cuts[1]!.done.resolve({ found: 1, card: h.card('b') });
	await turn();
	const [a] = h.shown();

	h.queue.remove(a!.key);
	assert.deepEqual(stages(h.shown()), ['cut'], 'gone from the list');
	assert.deepEqual(h.released, ['a'], 'its cut-out let go');
	assert.equal(h.asks.length, 1, "b not sent while a's request is on its way");

	h.asks[0]!.done.resolve(answer('CONFIDENT'));
	await turn();
	assert.equal(h.asks.length, 2, 'b sent once it is answered');
	assert.equal(h.shown().length, 1, "a's answer dropped");
	assert.deepEqual(h.settled, [], 'nothing of a shown');
});

test('a scan discarded while its card is looked for: the card is let go when it is found, and never sent', async () => {
	const h = harness();
	h.queue.take(photo('a'), false);
	h.queue.remove(h.shown()[0]!.key);
	h.cuts[0]!.done.resolve({ found: 1, card: h.card('a') });
	await turn();
	assert.deepEqual(h.released, ['a']);
	assert.equal(h.asks.length, 0);
	assert.deepEqual(h.shown(), []);
});

test('"Add N" takes a match and a card the person chose; never a best guess, a scan not recognised, or one not identified', async () => {
	const h = harness();
	const answers: (Confidence | null)[] = [
		'CONFIDENT',
		'AMBIGUOUS',
		'NO_MATCH',
		'AMBIGUOUS',
		'NO_MATCH',
		null,
	];
	for (const a of answers) h.queue.take(photo(String(a)), false);
	for (const [i, a] of answers.entries()) {
		h.cuts[i]!.done.resolve({ found: 1, card: h.card(String(i)) });
		await turn();
		if (a) {
			h.asks[i]!.done.resolve(answer(a));
			await turn();
		}
	}
	const keys = h.shown().map((s) => s.key);
	const picked = answer('CONFIDENT', 'Kor Outfitter').candidates[0]!;
	h.queue.choose(keys[3]!, picked);
	h.queue.choose(keys[4]!, picked);

	assert.deepEqual(h.shown().map(kindOf), ['match', 'guess', 'none', 'chosen', 'chosen', 'identifying']);
	assert.deepEqual(h.shown().map(addable), [true, false, false, true, true, false]);
	assert.deepEqual(counts(h.shown()), { photos: 6, working: 1 });
});

test('each scan keeps the foil it was taken with, and the foil set in its review', () => {
	const h = harness();
	h.queue.take(photo('a'), true);
	h.queue.take(photo('b'), false);
	h.queue.setFoil(h.shown()[1]!.key, true);
	h.queue.setFoil(h.shown()[0]!.key, false);
	assert.deepEqual(
		h.shown().map((s) => s.foil),
		[false, true],
	);
});

test('discarding every scan lets go of every cut-out, and an answer still on its way is dropped', async () => {
	const h = harness();
	h.queue.take(photo('a'), false);
	h.queue.take(photo('b'), false);
	h.cuts[0]!.done.resolve({ found: 1, card: h.card('a') });
	await turn();
	h.queue.remove(...h.shown().map((s) => s.key));
	assert.deepEqual([h.shown(), h.released], [[], ['a']]);
	h.asks[0]!.done.resolve(answer('CONFIDENT'));
	h.cuts[1]!.done.resolve({ found: 1, card: h.card('b') });
	await turn();
	assert.deepEqual([h.shown(), h.released], [[], ['a', 'b']]);
});

test('a scan whose Add is on its way is marked so and not added again, by Add or "Add N"; added it leaves the list, failed it stays and can be added again', async () => {
	const h = harness();
	h.queue.take(photo('a'), false);
	h.cuts[0]!.done.resolve({ found: 1, card: h.card('a') });
	await turn();
	h.asks[0]!.done.resolve(answer('CONFIDENT'));
	await turn();
	const [scan] = h.shown();
	const sends: ReturnType<typeof later<string>>[] = [];
	const send = () => {
		const done = later<string>();
		sends.push(done);
		return done.promise;
	};

	const first = h.queue.add(scan!.key, send);
	assert.deepEqual(
		[h.shown()[0]!.adding, addable(h.shown()[0]!)],
		[true, false],
		'being added, not taken by "Add N"',
	);
	assert.equal(await h.queue.add(scan!.key, send), undefined, 'a second Add sends nothing');
	assert.equal(sends.length, 1);
	sends[0]!.reject(new Error('Internal server error'));
	await assert.rejects(first, /Internal server error/);
	assert.deepEqual([h.shown()[0]!.adding, addable(h.shown()[0]!)], [false, true], 'failed: as it was');

	const again = h.queue.add(scan!.key, send);
	sends[1]!.resolve('added');
	assert.equal(await again, 'added');
	assert.deepEqual(h.shown(), [], 'added: gone from the list');
	assert.deepEqual(h.released, ['a'], 'its cut-out let go');
});
