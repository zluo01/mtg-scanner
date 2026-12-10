import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import { CardStore, type NewCard } from '../src/db.ts';
import { ImageStore } from '../src/images.ts';
import { Library } from '../src/library.ts';
import { oldDatabase, stores, tempDir } from './helpers.ts';

const bolt = (id: string, extra: Partial<NewCard> = {}): NewCard => ({
	card_id: id,
	scryfall_id: 'sf-bolt',
	name: 'Lightning Bolt',
	set_code: 'm11',
	collector_number: '146',
	foil: false,
	...extra,
});
/** A card of another printing, which the one-row rule keeps apart from the Bolts. */
const chain = (id: string): NewCard =>
	bolt(id, { scryfall_id: 'sf-chain', name: 'Chain Lightning', set_code: 'leg', collector_number: '1' });
const OLD = '2020-01-01T00:00:00.000Z';
const PHOTO_A = new Uint8Array([1, 2, 3]);
const PHOTO_B = new Uint8Array([9, 9, 9]);

test('add folds into the card that owns the printing + foil and bumps its added date', async () => {
	const s = await stores();
	try {
		const first = s.library.add(bolt('a', { created_at: OLD }));
		assert.equal(first.merged, false);
		const second = s.library.add(bolt('b', { count: 2 }));
		assert.equal(second.merged, true);
		assert.equal(second.card.card_id, 'a');
		assert.equal(second.card.count, 3);
		assert.ok(second.card.created_at > OLD, 'the survivor takes the newest added date');
		assert.equal(s.cards.count(), 1);
		assert.equal(s.cards.get('b'), null);

		// Foil is part of the key, and so is the printing.
		assert.equal(s.library.add(bolt('c', { foil: true })).merged, false);
		assert.equal(s.library.add(chain('d')).merged, false);
		assert.equal(s.cards.count(), 3);
	} finally {
		await s.cleanup();
	}
});

test('addScan stores the photo, keeps an existing photo, and adds nothing when the photo cannot be written', async () => {
	const s = await stores();
	try {
		await s.library.addScan(bolt('a'), PHOTO_A);
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('a'))), PHOTO_A);
		const folded = await s.library.addScan(bolt('b'), PHOTO_B);
		assert.equal(folded.card.card_id, 'a');
		assert.equal(folded.card.count, 2);
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('a'))), PHOTO_A, 'existing photo kept');
		assert.equal(s.images.has('b'), false);

		// A card without a photo (an import) gains the scan's photo.
		s.library.add(bolt('imp', { foil: true }));
		const gained = await s.library.addScan(bolt('scan', { foil: true }), PHOTO_B);
		assert.equal(gained.card.card_id, 'imp');
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('imp'))), PHOTO_B);

		// Write failure: no copy is added, whether the scan would have folded or been new.
		const failing = new (class extends ImageStore {
			override async write(): Promise<void> {
				throw new Error('disk full');
			}
		})(s.images.dir);
		const lib = new Library(s.cards, failing);
		s.library.add(bolt('nophoto', { scryfall_id: 'sf-np' }));
		await assert.rejects(lib.addScan(bolt('x', { scryfall_id: 'sf-np' }), PHOTO_A), /disk full/);
		assert.equal(s.cards.get('nophoto')?.count, 1, 'no copy was folded in');
		await assert.rejects(lib.addScan(bolt('y', { scryfall_id: 'sf-new' }), PHOTO_A), /disk full/);
		assert.equal(s.cards.get('y'), null, 'no row was created');
	} finally {
		await s.cleanup();
	}
});

test('a folded scan whose photo cannot be written leaves the card as it was, added date included', async () => {
	const s = await stores();
	try {
		s.cards.insert(bolt('owned', { count: 3, created_at: OLD }));
		const failing = new (class extends ImageStore {
			override async write(): Promise<void> {
				throw new Error('disk full');
			}
		})(s.images.dir);
		await assert.rejects(new Library(s.cards, failing).addScan(bolt('scan'), PHOTO_A), /disk full/);
		const after = s.cards.get('owned');
		assert.equal(after?.count, 3, 'no copy was added');
		assert.equal(after?.created_at, OLD, 'nothing was added, so the added date has not moved');
	} finally {
		await s.cleanup();
	}
});

test('a scan whose photo cannot be written leaves another scan of the printing, added meanwhile, in place', async () => {
	const s = await stores();
	try {
		// The first photo write waits until it is released and then fails; later writes succeed.
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		let writes = 0;
		const images = new (class extends ImageStore {
			override async write(cardId: string, data: Uint8Array): Promise<void> {
				if (writes++ > 0) return super.write(cardId, data);
				await held;
				throw new Error('disk full');
			}
		})(s.images.dir);
		const lib = new Library(s.cards, images);
		s.cards.insert(bolt('owned'));

		// Both scans are started before the first write is released, and awaited only afterwards.
		const first = assert.rejects(lib.addScan(bolt('s1'), PHOTO_A), /disk full/);
		const second = lib.addScan(bolt('s2'), PHOTO_B);
		release();
		await Promise.all([first, second]);
		assert.equal(s.cards.get('owned')?.count, 2, 'one owned copy and the scan that succeeded');
	} finally {
		await s.cleanup();
	}
});

test('addScan removes the photo it wrote when the row cannot be added, and never a photo the card already had', async () => {
	const s = await stores();
	try {
		// The store refuses a count of 0, after the photo has been written.
		await assert.rejects(s.library.addScan(bolt('bad', { count: 0 }), PHOTO_A), /count must be a positive/);
		assert.equal(s.cards.get('bad'), null);
		assert.equal(existsSync(s.images.pathFor('bad')), false);
		assert.equal(s.images.has('bad'), false);

		// A scan that would fold into a card without a photo (an import) wrote it under that card's id.
		s.library.add(bolt('imported', { foil: true }));
		await assert.rejects(
			s.library.addScan(bolt('bad-fold', { foil: true, count: 0 }), PHOTO_A),
			/count must be a positive/,
		);
		assert.equal(s.cards.get('imported')?.count, 1, 'no copy was added');
		assert.equal(existsSync(s.images.pathFor('imported')), false, 'the photo written for it is gone');
		assert.equal(s.images.has('imported'), false);

		// A scan that would fold into a card with a photo wrote none; the card keeps its own.
		await s.library.addScan(bolt('shown'), PHOTO_B);
		await assert.rejects(
			s.library.addScan(bolt('bad-held', { count: 0 }), PHOTO_A),
			/count must be a positive/,
		);
		assert.equal(s.cards.get('shown')?.count, 1, 'no copy was added');
		assert.equal(existsSync(s.images.pathFor('shown')), true, 'its own photo kept');
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('shown'))), PHOTO_B, 'unchanged');
		assert.equal(s.images.has('shown'), true);

		assert.deepEqual(await readdir(s.images.dir), ['shown.jpg'], 'no other photo is left');
	} finally {
		await s.cleanup();
	}
});

test('two scans of the same new printing at once leave one card and one photo', async () => {
	const s = await stores();
	try {
		// Each scan looks for an owner before the other has added its row, so each writes its own photo.
		await Promise.all([s.library.addScan(bolt('s1'), PHOTO_A), s.library.addScan(bolt('s2'), PHOTO_B)]);
		const [survivor] = s.cards.list();
		assert.equal(s.cards.count(), 1);
		assert.equal(survivor?.count, 2);
		assert.deepEqual(await readdir(s.images.dir), [`${survivor?.card_id}.jpg`]);
	} finally {
		await s.cleanup();
	}
});

test('change folds a corrected printing into the card that already holds it', async () => {
	const s = await stores();
	try {
		const asBolt = {
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
		};
		await s.library.addScan(bolt('c1'), PHOTO_A);
		await s.library.addScan(chain('c2'), PHOTO_B);
		await s.library.addScan(
			bolt('c3', {
				scryfall_id: 'sf-helix',
				name: 'Lightning Helix',
				set_code: 'rav',
				collector_number: '10',
			}),
			PHOTO_B,
		);
		assert.equal(s.cards.count(), 3);

		// A card corrected onto a printing another card holds.
		const corrected = await s.library.change('c2', asBolt);
		assert.equal(corrected.card_id, 'c1');
		assert.equal(corrected.count, 2);
		assert.equal(s.cards.get('c2'), null);
		assert.equal(s.images.has('c2'), false);

		// The same, with a copy more in the same change: c1's 2, c3's 1 and the one added.
		const counted = await s.library.change('c3', { ...asBolt, count_change: 1 });
		assert.equal(counted.card_id, 'c1');
		assert.equal(counted.count, 4);
		assert.equal(s.cards.get('c3'), null);
		assert.equal(s.cards.count(), 1);

		// The survivor kept its own photo and the folded rows' photos are gone.
		assert.deepEqual(await readdir(s.images.dir), ['c1.jpg']);
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('c1'))), PHOTO_A);
	} finally {
		await s.cleanup();
	}
});

test('change folds into a twin and moves the photo when the twin has none', async () => {
	const s = await stores();
	try {
		s.library.add(bolt('nonfoil', { created_at: OLD }));
		await s.library.addScan(bolt('foil', { foil: true }), PHOTO_A);
		const survivor = await s.library.change('foil', { foil: false });
		assert.equal(survivor.card_id, 'nonfoil');
		assert.equal(survivor.count, 2);
		assert.ok(survivor.created_at > OLD);
		assert.equal(s.cards.get('foil'), null);
		assert.equal(s.images.has('foil'), false);
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('nonfoil'))), PHOTO_A);

		// No twin: an ordinary update. A twin with a photo keeps its own.
		const alone = await s.library.change('nonfoil', { count_change: 1 });
		assert.equal(alone.card_id, 'nonfoil');
		assert.equal(alone.count, 3);
		await s.library.addScan(bolt('other', { foil: true }), PHOTO_B);
		const kept = await s.library.change('other', { foil: false });
		assert.equal(kept.card_id, 'nonfoil');
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('nonfoil'))), PHOTO_A);
		assert.equal(s.images.has('other'), false);
		await assert.rejects(
			s.library.change('missing', { count_change: 1 }),
			(e: unknown) => e instanceof HTTPException && e.status === 404,
		);
	} finally {
		await s.cleanup();
	}
});

test('remove deletes the row with its photo', async () => {
	const s = await stores();
	try {
		await s.library.addScan(bolt('a', { count: 2 }), PHOTO_A);
		assert.equal(await s.library.remove('a'), true);
		assert.equal(s.cards.get('a'), null);
		assert.equal(s.images.has('a'), false);
		assert.equal(await s.library.remove('a'), false);

		// A card without a printing, which a database older than that rule may hold, is removed the same
		// way, photo and all: such a card can be given a printing or deleted.
		const file = path.join(s.dir, 'old.db');
		oldDatabase(file, [['p1', null]]);
		const old = CardStore.open(file);
		try {
			await s.images.write('p1', PHOTO_B);
			assert.equal(await new Library(old, s.images).remove('p1'), true);
			assert.equal(old.get('p1'), null);
			assert.equal(s.images.has('p1'), false);
			assert.equal(existsSync(s.images.pathFor('p1')), false, 'its photo is gone');
		} finally {
			old.close();
		}
	} finally {
		await s.cleanup();
	}
});

test('dedupeAll folds rows written before the rule, then the rule can be enforced', async () => {
	const s = await stores();
	// A database from before the rule: no index yet, duplicates allowed.
	const { CardStore } = await import('../src/db.ts');
	const legacy = CardStore.open(':memory:', { enforcePrintingRule: false });
	const library = new Library(legacy, s.images);
	try {
		legacy.insert(bolt('old', { created_at: OLD }));
		legacy.insert(bolt('mid', { count: 2, created_at: '2023-01-01T00:00:00.000Z' }));
		await s.images.write('mid', PHOTO_A);
		legacy.insert(bolt('new', { created_at: '2026-01-01T00:00:00.000Z' }));
		legacy.insert(bolt('foil', { foil: true }));
		assert.equal(legacy.hasDuplicatePrintings(), true);
		assert.equal(await library.dedupeAll(), 2);
		const kept = legacy.get('old');
		assert.equal(kept?.count, 4);
		assert.equal(kept?.created_at, '2026-01-01T00:00:00.000Z');
		assert.equal(legacy.count(), 2);
		assert.equal(s.images.has('old'), true);
		assert.equal(s.images.has('mid'), false);
		legacy.enforcePrintingRule();
		assert.equal(legacy.printingRuleEnforced(), true);
		assert.equal(await library.dedupeAll(), 0);
		// From here the database refuses what the fold used to repair.
		assert.throws(() => legacy.insert(bolt('again')), /UNIQUE/);
		assert.equal(library.add(bolt('again')).card.card_id, 'old');
	} finally {
		legacy.close();
		await s.cleanup();
	}
});

test('dedupeAll keeps the oldest row whatever the insertion order and leaves other printings alone', async () => {
	const s = await stores();
	const legacy = CardStore.open(':memory:', { enforcePrintingRule: false });
	const library = new Library(legacy, s.images);
	try {
		// The newer row was written first, so its rowid is the lower one.
		legacy.insert(bolt('recent', { created_at: '2026-01-01T00:00:00.000Z' }));
		await s.images.write('recent', PHOTO_A);
		legacy.insert(bolt('ancient', { created_at: '2019-01-01T00:00:00.000Z' }));
		legacy.insert(chain('other'));

		assert.equal(await library.dedupeAll(), 1);
		const kept = legacy.get('ancient');
		assert.equal(kept?.count, 2);
		assert.equal(kept?.created_at, '2026-01-01T00:00:00.000Z', 'the newest added date');
		assert.equal(legacy.get('recent'), null);
		assert.deepEqual(new Uint8Array(await readFile(s.images.pathFor('ancient'))), PHOTO_A);
		assert.equal(s.images.has('recent'), false);
		assert.equal(legacy.get('other')?.count, 1);
		assert.equal(legacy.count(), 2);
	} finally {
		legacy.close();
		await s.cleanup();
	}
});

test('dedupeAll never folds rows without a printing, which a database older than that rule may hold', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	try {
		oldDatabase(file, [
			['a', 'sf-x'],
			['b', 'sf-x'],
			['p1', null],
			['p2', null],
		]);
		const store = CardStore.open(file);
		assert.equal(await new Library(store, new ImageStore(path.join(dir, 'scans'))).dedupeAll(), 1);
		assert.equal(store.count(), 3);
		assert.equal(store.get('p1')?.count, 1);
		assert.equal(store.get('p2')?.count, 1);
		store.close();
	} finally {
		await cleanup();
	}
});

test('a card without a printing, which a database older than that rule may hold, can be given one, and folds into the card that holds it', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	try {
		oldDatabase(file, [
			['held', 'sf-bolt'],
			['p1', null],
			['p2', null],
		]);
		const store = CardStore.open(file);
		const images = new ImageStore(path.join(dir, 'scans'));
		const library = new Library(store, images);
		const given = await library.change('p1', { scryfall_id: 'sf-chain' });
		assert.deepEqual([given.card_id, given.scryfall_id], ['p1', 'sf-chain'], 'a printing nobody holds');
		// p2 has a photo and the card it folds into has none: the survivor takes it.
		await images.write('p2', PHOTO_A);
		const folded = await library.change('p2', { scryfall_id: 'sf-bolt' });
		assert.deepEqual([folded.card_id, folded.count], ['held', 2], 'a printing another card holds');
		assert.equal(store.get('p2'), null);
		assert.deepEqual(new Uint8Array(await readFile(images.pathFor('held'))), PHOTO_A, 'the photo came along');
		assert.deepEqual(await readdir(images.dir), ['held.jpg']);
		store.close();
	} finally {
		await cleanup();
	}
});

test('a database file from before the rule opens without it, is folded once, and reopens with it', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	try {
		// Written before the rule: two rows for one printing + foil, and a card of another printing.
		const before = CardStore.open(file, { enforcePrintingRule: false });
		before.insert(bolt('old', { created_at: OLD }));
		before.insert(bolt('new', { count: 2, created_at: '2025-01-01T00:00:00.000Z' }));
		before.insert(chain('other'));
		before.close();

		// What the server does at startup: open with the defaults, fold, then enforce.
		const startup = CardStore.open(file);
		assert.equal(startup.printingRuleEnforced(), false);
		assert.equal(startup.hasDuplicatePrintings(), true);
		assert.equal(startup.count(), 3);
		const images = new ImageStore(path.join(dir, 'scans'));
		assert.equal(await new Library(startup, images).dedupeAll(), 1);
		startup.enforcePrintingRule();
		startup.close();

		const next = CardStore.open(file);
		assert.equal(next.printingRuleEnforced(), true);
		const kept = next.get('old');
		assert.equal(kept?.count, 3);
		assert.equal(kept?.created_at, '2025-01-01T00:00:00.000Z');
		assert.equal(next.get('new'), null);
		assert.equal(next.count(), 2);
		next.close();
	} finally {
		await cleanup();
	}
});
