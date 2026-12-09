import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { CardStore } from '../src/db.ts';
import { HttpError } from '../src/errors.ts';
import { oldDatabase, tempDir } from './helpers.ts';

const newCard = (id: string, extra: Partial<Parameters<CardStore['insert']>[0]> = {}) => ({
	card_id: id,
	scryfall_id: `sf-${id}`,
	name: `Card ${id}`,
	set_code: 'm11',
	collector_number: '1',
	foil: false,
	...extra,
});

test('insert + get + list', () => {
	const db = CardStore.open(':memory:');
	const a = db.insert(newCard('a'));
	assert.equal(a.count, 1);
	assert.equal(a.foil, false);
	assert.equal(a.created_at, a.updated_at);
	db.insert(newCard('b'));
	assert.equal(db.get('a')?.name, 'Card a');
	assert.equal(db.get('nope'), null);
	assert.deepEqual(
		db.list().map((c) => c.card_id),
		['b', 'a'],
	);
	assert.equal(db.count(), 2);
	db.close();
});

test('insert accepts a count and a created_at, and validates the count', () => {
	const db = CardStore.open(':memory:');
	const a = db.insert(newCard('a', { count: 4, created_at: '2020-01-01T00:00:00.000Z' }));
	assert.equal(a.count, 4);
	assert.equal(a.created_at, '2020-01-01T00:00:00.000Z');
	assert.notEqual(a.updated_at, a.created_at);
	assert.throws(
		() => db.insert(newCard('b', { count: 0 })),
		(e: unknown) => e instanceof HttpError && e.status === 400,
	);
	assert.throws(() => db.insert(newCard('c', { count: 1.5 })));
	db.close();
});

test('transaction commits on return and rolls back on throw', () => {
	const db = CardStore.open(':memory:');
	assert.equal(
		db.transaction(() => {
			db.insert(newCard('a'));
			return 'done';
		}),
		'done',
	);
	assert.throws(() =>
		db.transaction(() => {
			db.insert(newCard('b'));
			throw new Error('boom');
		}),
	);
	assert.deepEqual(
		db.list().map((c) => c.card_id),
		['a'],
	);
	db.close();
});

test('the database itself refuses a second row for a printing + foil', () => {
	const db = CardStore.open(':memory:');
	assert.equal(db.printingRuleEnforced(), true);
	db.insert(newCard('a', { scryfall_id: 'sf-x' }));
	assert.throws(() => db.insert(newCard('b', { scryfall_id: 'sf-x' })), /UNIQUE/);
	db.insert(newCard('c', { scryfall_id: 'sf-x', foil: true })); // foil is a different card
	assert.equal(db.count(), 2);
	db.close();
});

test('the database itself refuses a card without a printing, on insert and on update', () => {
	const db = CardStore.open(':memory:');
	// The types forbid a missing printing, so it is forced in: this is the database's own rule.
	const none = null as unknown as string;
	assert.throws(() => db.insert(newCard('p', { scryfall_id: none })), /a card needs a printing/);
	assert.throws(() => db.upsert(newCard('p', { scryfall_id: none })), /a card needs a printing/);
	db.insert(newCard('a'));
	assert.throws(() => db.update('a', { scryfall_id: none }), /a card needs a printing/);
	assert.equal(db.get('a')?.scryfall_id, 'sf-a');
	assert.equal(db.count(), 1);
	db.close();
});

test('upsert folds into the owning row in one statement', () => {
	const db = CardStore.open(':memory:');
	const bolt = (id: string, extra: Partial<Parameters<CardStore['upsert']>[0]> = {}) =>
		newCard(id, { scryfall_id: 'sf-x', ...extra });
	const first = db.upsert(bolt('a', { created_at: '2020-01-01T00:00:00.000Z' }));
	assert.equal(first.merged, false);
	assert.equal(first.card.card_id, 'a');
	const second = db.upsert(bolt('b', { count: 2, created_at: '2025-01-01T00:00:00.000Z' }));
	assert.equal(second.merged, true);
	assert.equal(second.card.card_id, 'a');
	assert.equal(second.card.count, 3);
	assert.equal(second.card.created_at, '2025-01-01T00:00:00.000Z', 'newest added date');
	assert.equal(db.get('b'), null);
	const older = db.upsert(bolt('c', { created_at: '2010-01-01T00:00:00.000Z' }));
	assert.equal(older.card.created_at, '2025-01-01T00:00:00.000Z', 'an older addition keeps the newer date');
	assert.equal(older.card.count, 4);
	assert.equal(db.upsert(bolt('f', { foil: true })).merged, false);
	assert.equal(db.count(), 2);
	assert.throws(() => db.upsert(bolt('z', { count: 0 })));
	db.close();
});

test('a database from before the rule is opened without the index until it is folded', () => {
	const db = CardStore.open(':memory:', { enforcePrintingRule: false });
	assert.equal(db.printingRuleEnforced(), false);
	db.insert(newCard('a', { scryfall_id: 'sf-x' }));
	db.insert(newCard('b', { scryfall_id: 'sf-x' }));
	assert.equal(db.hasDuplicatePrintings(), true);
	assert.throws(() => db.enforcePrintingRule(), /UNIQUE/);
	db.merge('a', 'b');
	assert.equal(db.hasDuplicatePrintings(), false);
	db.enforcePrintingRule();
	assert.equal(db.printingRuleEnforced(), true);
	assert.throws(() => db.insert(newCard('c', { scryfall_id: 'sf-x' })), /UNIQUE/);
	db.close();
});

test('insert rejects duplicate ids', () => {
	const db = CardStore.open(':memory:');
	db.insert(newCard('a'));
	assert.throws(() => db.insert(newCard('a')));
	// The same id on another printing is refused by the primary key alone: the printing rule has
	// nothing to say about it.
	assert.throws(() => db.insert(newCard('a', { scryfall_id: 'sf-other' })), /cards\.card_id/);
	assert.equal(db.count(), 1);
	db.close();
});

test('findDuplicates matches printing + foil, oldest first', () => {
	const db = CardStore.open(':memory:', { enforcePrintingRule: false });
	// The newer row goes in first, so only the added date can put `a` ahead of `b`.
	db.insert(newCard('b', { scryfall_id: 'sf-x', created_at: '2025-01-01T00:00:00.000Z' }));
	db.insert(newCard('a', { scryfall_id: 'sf-x', created_at: '2020-01-01T00:00:00.000Z' }));
	db.insert(newCard('c', { scryfall_id: 'sf-x', foil: true }));
	db.insert(newCard('d', { scryfall_id: 'sf-y' }));
	assert.deepEqual(
		db.findDuplicates('sf-x', false).map((c) => c.card_id),
		['a', 'b'],
	);
	assert.deepEqual(
		db.findDuplicates('sf-x', true).map((c) => c.card_id),
		['c'],
	);
	assert.deepEqual(db.findDuplicates('sf-z', false), []);
	db.close();
});

test('update is partial and bumps updated_at', (t) => {
	// The store's clock is under the test's control: the update comes a second after the insert.
	t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-01-01T00:00:00.000Z') });
	const db = CardStore.open(':memory:');
	const before = db.insert(newCard('a', { foil: true }));
	t.mock.timers.tick(1000);
	const after = db.update('a', { count_change: 1 });
	assert.equal(after.count, 2);
	assert.equal(after.name, 'Card a');
	assert.equal(after.scryfall_id, 'sf-a');
	assert.deepEqual(
		[before.updated_at, after.updated_at],
		['2030-01-01T00:00:00.000Z', '2030-01-01T00:00:01.000Z'],
	);
	assert.equal(after.created_at, before.created_at);

	// The two other updates the app sends, the printing fix and the foil toggle, change no count and bump it
	// too, each a second later: update.sql "Always bumps updated_at". The card is foil, and the printing fix,
	// which leaves foil out, keeps it so; the toggle then turns it off.
	t.mock.timers.tick(1000);
	const printing = { scryfall_id: 'sf-new', name: 'New', set_code: 'leg', collector_number: '9' };
	const fixed = db.update('a', printing);
	assert.equal(fixed.scryfall_id, 'sf-new');
	assert.equal(fixed.collector_number, '9');
	assert.equal(fixed.foil, true);
	assert.equal(fixed.count, 2);
	assert.equal(fixed.updated_at, '2030-01-01T00:00:02.000Z');
	t.mock.timers.tick(1000);
	const toggled = db.update('a', { foil: false });
	assert.equal(toggled.foil, false);
	assert.equal(toggled.scryfall_id, 'sf-new');
	assert.equal(toggled.updated_at, '2030-01-01T00:00:03.000Z');
	// The same printing picked again changes no value, and still bumps it; foil, left out again, stays off as
	// the printing fix kept it on.
	t.mock.timers.tick(1000);
	const again = db.update('a', printing);
	assert.deepEqual([again.foil, again.updated_at], [false, '2030-01-01T00:00:04.000Z']);
	// The foil the card already has, sent again, keeps it, and still bumps it.
	t.mock.timers.tick(1000);
	const same = db.update('a', { foil: false });
	assert.deepEqual([same.foil, same.updated_at], [false, '2030-01-01T00:00:05.000Z']);

	assert.equal(db.update('a', {}).count, 2);
	db.close();
});

test('update of missing card throws 404', () => {
	const db = CardStore.open(':memory:');
	assert.throws(
		() => db.update('nope', { count_change: 1 }),
		(e: unknown) => e instanceof HttpError && e.status === 404,
	);
	db.close();
});

test('delete reports whether a row existed', () => {
	const db = CardStore.open(':memory:');
	db.insert(newCard('a'));
	assert.equal(db.delete('a'), true);
	assert.equal(db.delete('a'), false);
	assert.equal(db.count(), 0);
	db.close();
});

test('merge adds counts, takes the newer added date and deletes source', () => {
	const db = CardStore.open(':memory:', { enforcePrintingRule: false });
	db.insert(newCard('t', { count: 3, created_at: '2020-01-01T00:00:00.000Z' }));
	db.insert(newCard('s', { count: 5, created_at: '2025-06-01T00:00:00.000Z' }));
	db.insert(newCard('other'));

	const merged = db.merge('t', 's');
	assert.equal(merged.card_id, 't');
	assert.equal(merged.count, 8);
	assert.equal(merged.created_at, '2025-06-01T00:00:00.000Z');
	assert.equal(db.get('s'), null);
	assert.equal(db.get('other')?.count, 1);

	// An older source leaves the target's date alone.
	db.insert(newCard('older', { created_at: '2010-01-01T00:00:00.000Z' }));
	assert.equal(db.merge('t', 'older').created_at, '2025-06-01T00:00:00.000Z');
	db.close();
});

test('merge validates both sides before writing', () => {
	const db = CardStore.open(':memory:');
	db.insert(newCard('t'));
	db.insert(newCard('s', { scryfall_id: 'sf-other' }));
	assert.throws(
		() => db.merge('t', 't'),
		(e: unknown) => e instanceof HttpError && e.status === 400,
	);
	assert.throws(
		() => db.merge('t', 'missing'),
		(e: unknown) => e instanceof HttpError && e.status === 404,
	);
	assert.throws(
		() => db.merge('missing', 's'),
		(e: unknown) => e instanceof HttpError && e.status === 404,
	);
	// Nothing changed.
	assert.equal(db.get('t')?.count, 1);
	assert.equal(db.get('s')?.count, 1);
	db.close();
});

test('list is newest first by added date, not by insertion order', () => {
	const db = CardStore.open(':memory:');
	db.insert(newCard('newer', { created_at: '2025-01-01T00:00:00.000Z' }));
	db.insert(newCard('older', { created_at: '2020-01-01T00:00:00.000Z' }));
	db.insert(newCard('middle', { created_at: '2022-01-01T00:00:00.000Z' }));
	assert.deepEqual(
		db.list().map((c) => c.card_id),
		['newer', 'middle', 'older'],
	);
	// A fold or an import that moves the added date moves the card in the list.
	db.update('older', { created_at: '2030-01-01T00:00:00.000Z' });
	assert.deepEqual(
		db.list().map((c) => c.card_id),
		['older', 'newer', 'middle'],
	);
	db.close();
});

test('cards added at the same moment are listed last inserted first', () => {
	const db = CardStore.open(':memory:');
	db.insert(newCard('first', { created_at: '2026-01-01T00:00:00.000Z' }));
	db.insert(newCard('second', { created_at: '2026-01-01T00:00:00.000Z' }));
	assert.deepEqual(
		db.list().map((c) => c.card_id),
		['second', 'first'],
	);
	db.close();
});

test('upsert in set mode takes the given count and moves the added date only when copies were gained', (t) => {
	// The store's clock is under the test's control, so "touched" and "not touched" are exact.
	t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-01-01T00:00:00.000Z') });
	const db = CardStore.open(':memory:');
	const next = (id: string, count: number, created_at: string) => {
		t.mock.timers.tick(1000);
		return db.upsert(newCard(id, { scryfall_id: 'sf-x', count, created_at }), 'set');
	};
	const dates = (c: { card_id: string; count: number; created_at: string; updated_at: string }) => ({
		card_id: c.card_id,
		count: c.count,
		created_at: c.created_at,
		updated_at: c.updated_at,
	});

	const first = next('a', 3, '2022-01-01T00:00:00.000Z');
	assert.equal(first.merged, false);
	assert.deepEqual(dates(first.card), {
		card_id: 'a',
		count: 3,
		created_at: '2022-01-01T00:00:00.000Z',
		updated_at: '2030-01-01T00:00:01.000Z',
	});

	// The same count: the row is not touched at all, whatever date the file carries.
	const same = next('b', 3, '2025-01-01T00:00:00.000Z');
	assert.equal(same.merged, true);
	assert.deepEqual(same.card, first.card);

	// More copies: the count is the given one and the added date moves forward.
	const more = next('c', 7, '2025-01-01T00:00:00.000Z');
	assert.equal(more.merged, true);
	assert.deepEqual(dates(more.card), {
		card_id: 'a',
		count: 7,
		created_at: '2025-01-01T00:00:00.000Z',
		updated_at: '2030-01-01T00:00:03.000Z',
	});

	// More copies from an older file: the added date never moves back.
	assert.deepEqual(dates(next('d', 9, '2010-01-01T00:00:00.000Z').card), {
		card_id: 'a',
		count: 9,
		created_at: '2025-01-01T00:00:00.000Z',
		updated_at: '2030-01-01T00:00:04.000Z',
	});

	// Fewer copies: the count is taken, and nothing was added, so the added date stays.
	assert.deepEqual(dates(next('e', 2, '2026-06-01T00:00:00.000Z').card), {
		card_id: 'a',
		count: 2,
		created_at: '2025-01-01T00:00:00.000Z',
		updated_at: '2030-01-01T00:00:05.000Z',
	});

	assert.equal(db.count(), 1);
	assert.throws(
		() => db.upsert(newCard('z', { scryfall_id: 'sf-x', count: 0 }), 'set'),
		(e: unknown) => e instanceof HttpError && e.status === 400,
	);
	assert.equal(db.get('a')?.count, 2);
	db.close();
});

test('update with an empty patch still reports a missing card', () => {
	const db = CardStore.open(':memory:');
	assert.throws(
		() => db.update('missing', {}),
		(e: unknown) => e instanceof HttpError && e.status === 404 && e.message === 'Card missing not found',
	);
	db.close();
});

test('update moves the count one copy from what the row holds, and never below 1 or above 9999', () => {
	const db = CardStore.open(':memory:');
	// The row holds 7, whatever count a screen last loaded: one more is 8.
	db.insert(newCard('a', { count: 7 }));
	assert.equal(db.update('a', { count_change: 1 }).count, 8);
	assert.equal(db.update('a', { count_change: -1 }).count, 7);

	db.insert(newCard('one', { count: 1 }));
	db.insert(newCard('most', { count: 9999 }));
	for (const [id, count_change] of [
		['one', -1],
		['most', 1],
	] as const) {
		assert.throws(
			() => db.update(id, { count_change }),
			(e: unknown) =>
				e instanceof HttpError && e.status === 400 && e.message === 'Copies must stay between 1 and 9999',
			`${id} ${count_change}`,
		);
	}
	assert.equal(db.get('one')?.count, 1);
	assert.equal(db.get('most')?.count, 9999);
	db.close();
});

test('update can move the added date, which folds and imports rely on', () => {
	const db = CardStore.open(':memory:');
	const before = db.insert(newCard('a', { created_at: '2020-01-01T00:00:00.000Z' }));
	const after = db.update('a', { created_at: '2030-01-01T00:00:00.000Z' });
	assert.equal(after.created_at, '2030-01-01T00:00:00.000Z');
	assert.equal(db.get('a')?.created_at, '2030-01-01T00:00:00.000Z');
	assert.equal(after.count, before.count);
	db.close();
});

test('a database file is opened in WAL mode and keeps its rows and the printing rule when reopened', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	try {
		const db = CardStore.open(file);
		assert.equal(db.printingRuleEnforced(), true);
		db.insert(newCard('a'));
		// In WAL mode writes go to a -wal file that exists beside the database while it is open.
		assert.equal(existsSync(`${file}-wal`), true);
		db.close();

		const again = CardStore.open(file);
		assert.deepEqual(
			again.list().map((c) => c.card_id),
			['a'],
		);
		assert.equal(again.printingRuleEnforced(), true);
		assert.throws(() => again.insert(newCard('b', { scryfall_id: 'sf-a' })), /UNIQUE/);
		again.close();
	} finally {
		await cleanup();
	}
});

test('a database file from before the rule that holds no duplicates gets the rule when reopened', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	try {
		const before = CardStore.open(file, { enforcePrintingRule: false });
		before.insert(newCard('a'));
		before.insert(newCard('b'));
		assert.equal(before.printingRuleEnforced(), false);
		before.close();

		const again = CardStore.open(file);
		assert.equal(again.printingRuleEnforced(), true);
		assert.equal(again.count(), 2);
		again.close();
	} finally {
		await cleanup();
	}
});

test('a database file written before every card needed a printing gets that rule when opened, and the one-row-per-printing index too: rows without a printing are not duplicates', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	try {
		oldDatabase(file, [
			['a', 'sf-a'],
			['p', null],
			['q', null],
		]);

		const db = CardStore.open(file);
		assert.equal(db.get('a')?.scryfall_id, 'sf-a');
		assert.equal(db.count(), 3, 'the rows it already held without a printing are not removed');
		assert.equal(db.printingRuleEnforced(), true, 'two rows without a printing are not duplicates');
		const none = null as unknown as string;
		assert.throws(() => db.insert(newCard('p', { scryfall_id: none })), /a card needs a printing/);
		assert.throws(() => db.update('a', { scryfall_id: none }), /a card needs a printing/);
		assert.equal(db.update('a', { count_change: 1 }).count, 2);
		db.close();

		// A file from between the two rules, which has the one-row-per-printing index and not yet the
		// triggers: it gets them when opened, and its rows without a printing are kept as well.
		const between = path.join(dir, 'between.db');
		oldDatabase(between, [
			['a', 'sf-a'],
			['p', null],
			['q', null],
		]);
		const raw = new DatabaseSync(between);
		raw.exec(
			'CREATE UNIQUE INDEX uq_cards_printing ON cards (scryfall_id, foil) WHERE scryfall_id IS NOT NULL',
		);
		raw.close();
		const later = CardStore.open(between);
		assert.equal(later.count(), 3, 'its rows without a printing are kept');
		assert.throws(() => later.insert(newCard('r', { scryfall_id: none })), /a card needs a printing/);
		assert.throws(() => later.update('a', { scryfall_id: none }), /a card needs a printing/);
		later.close();
	} finally {
		await cleanup();
	}
});
