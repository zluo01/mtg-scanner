import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEntry } from '../../shared/api.ts';
import { csvField, libraryToCsv, libraryToMoxfieldCsv, moxfieldTimestamp, parseCsv } from '../src/csv.ts';
import { parseMoxfieldCsv } from '../src/moxfield.ts';

const card = (overrides: Partial<CardEntry>): CardEntry => ({
	card_id: 'id-1',
	scryfall_id: 'sf-1',
	name: 'Lightning Bolt',
	set_code: 'm11',
	collector_number: '146',
	foil: false,
	count: 1,
	created_at: '2026-01-01T00:00:00.000Z',
	updated_at: '2026-01-01T00:00:00.000Z',
	has_photo: true,
	artist: 'Christopher Rush',
	type_line: 'Instant',
	rarity: 'common',
	set_name: 'Magic 2011',
	colors: 'R',
	mana_value: 1,
	released_at: '2010-07-16',
	face_names: null,
	...overrides,
});

test('csvField quotes only when needed', () => {
	assert.equal(csvField('plain'), 'plain');
	assert.equal(csvField(null), '');
	assert.equal(csvField(3), '3');
	assert.equal(csvField(true), 'true');
	assert.equal(csvField('a,b'), '"a,b"');
	assert.equal(csvField('say "hi"'), '"say ""hi"""');
	assert.equal(csvField('line\nbreak'), '"line\nbreak"');
	assert.equal(csvField('a\rb'), '"a\rb"');
});

test('libraryToCsv writes a header and one row per card', () => {
	const csv = libraryToCsv([
		card({}),
		card({
			card_id: 'id-2',
			// A printing the index no longer holds: the row is there, its attributes are not.
			scryfall_id: 'sf-gone',
			name: 'Old Promo',
			set_code: null,
			collector_number: null,
			artist: null,
			type_line: null,
			rarity: null,
			set_name: null,
			colors: null,
			mana_value: null,
			released_at: null,
			foil: true,
			count: 2,
		}),
	]);
	const lines = csv.trimEnd().split('\n');
	assert.equal(
		lines[0],
		'name,set_code,set_name,collector_number,rarity,artist,colors,mana_value,foil,count,scryfall_id,card_id,created_at',
	);
	assert.equal(
		lines[1],
		'Lightning Bolt,m11,Magic 2011,146,common,Christopher Rush,R,1,false,1,sf-1,id-1,2026-01-01T00:00:00.000Z',
	);
	assert.equal(lines[2], 'Old Promo,,,,,,,,true,2,sf-gone,id-2,2026-01-01T00:00:00.000Z');
});

test('libraryToCsv escapes names with commas', () => {
	const csv = libraryToCsv([card({ name: 'Ach! Hans, Run!' })]);
	assert.ok(csv.includes('"Ach! Hans, Run!",m11'));
});

test('parseCsv handles quotes, embedded commas and newlines, CRLF and a BOM', () => {
	assert.deepEqual(parseCsv('a,b\n1,2\n'), [
		['a', 'b'],
		['1', '2'],
	]);
	assert.deepEqual(parseCsv('﻿"Count","Name"\r\n"1","Ach! Hans, Run!"\r\n'), [
		['Count', 'Name'],
		['1', 'Ach! Hans, Run!'],
	]);
	assert.deepEqual(parseCsv('"say ""hi""","multi\nline",tail'), [['say "hi"', 'multi\nline', 'tail']]);
	assert.deepEqual(parseCsv('a,,c\n\n,\n'), [
		['a', '', 'c'],
		['', ''],
	]);
	assert.deepEqual(parseCsv(''), []);
	assert.deepEqual(parseCsv('x'), [['x']]);
});

test('parseCsv keeps a last line that has no newline and ends in an empty field', () => {
	assert.deepEqual(parseCsv('a,b\n1,'), [
		['a', 'b'],
		['1', ''],
	]);
	// Moxfield's last column (Purchase Price) is normally empty and quoted.
	assert.deepEqual(parseCsv('"Name","Price"\r\n"Bolt",""'), [
		['Name', 'Price'],
		['Bolt', ''],
	]);
});

test('moxfieldTimestamp converts ISO to Moxfield form', () => {
	assert.equal(moxfieldTimestamp('2026-09-01T00:24:01.653Z'), '2026-09-01 00:24:01.653000');
	assert.equal(moxfieldTimestamp('not a date'), '');
});

test('libraryToMoxfieldCsv writes Moxfield layout, one row per card', () => {
	const csv = libraryToMoxfieldCsv([
		card({ count: 3, foil: true, updated_at: '2026-09-01T00:24:01.653Z' }),
		card({ card_id: 'u', name: 'Mystery Card', set_code: 'xyz', collector_number: '7' }),
		card({ card_id: 'dfc', name: 'Fell the Profane // Fell Mire', set_code: 'mh3', collector_number: '244' }),
	]);
	const lines = csv.trimEnd().split('\n');
	assert.equal(
		lines[0],
		'"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"',
	);
	assert.equal(
		lines[1],
		'"3","3","Lightning Bolt","m11","Near Mint","English","foil","","2026-09-01 00:24:01.653000","146","False","False",""',
	);
	assert.equal(lines.length, 4);
	assert.equal(
		lines[2],
		'"1","1","Mystery Card","xyz","Near Mint","English","","","2026-01-01 00:00:00.000000","7","False","False",""',
	);
	assert.ok(
		lines[3]?.startsWith('"1","1","Fell the Profane // Fell Mire","mh3",'),
		'names pass through as given',
	);
	// What we write, we can read back.
	const rows = parseCsv(csv);
	assert.equal(rows.length, 4);
	assert.equal(rows[1]?.[2], 'Lightning Bolt');
});

test('libraryToMoxfieldCsv writes empty fields for a card with no set code or collector number', () => {
	// The set code and the number are labels a row may lack; the file still gets its two fields.
	const csv = libraryToMoxfieldCsv([
		card({ name: 'Mystery', set_code: null, collector_number: null, count: 2 }),
	]);
	const lines = csv.trimEnd().split('\n');
	assert.equal(lines.length, 2);
	assert.equal(
		lines[1],
		'"2","2","Mystery","","Near Mint","English","","","2026-01-01 00:00:00.000000","","False","False",""',
	);
});

/** Park-Miller from a fixed seed: every run sees the same inputs, so a failure can be repeated. */
const seeded = (seed: number) => (n: number) => {
	seed = (seed * 48271) % 2147483647;
	return seed % n;
};

/** What a CSV writer must quote, a space, and non-ASCII text without letter case (a set code keeps it). */
const PIECES = [',', '"', '\r', '\n', ' ', '稲妻'];

/** Up to four pieces: an empty field, or a mix of them at either end and inside. */
const text = (random: (n: number) => number) =>
	Array.from({ length: random(5) }, () => PIECES[random(PIECES.length)]).join('');

test('the full export reads back through parseCsv unchanged, whatever its text columns hold', () => {
	const random = seeded(1);
	// 67: the fewest cards with which seed 1 gives every text column a value quoted for a comma alone, one
	// for a quote alone, a CR alone and a LF alone, an empty one, a space at each end and non-ASCII text.
	const cards = Array.from({ length: 67 }, () =>
		card({
			name: text(random),
			set_code: text(random),
			set_name: text(random),
			collector_number: text(random),
			rarity: text(random),
			artist: text(random),
			colors: text(random),
			scryfall_id: text(random),
			card_id: text(random),
			created_at: text(random),
		}),
	);
	const [header = [], ...rows] = parseCsv(libraryToCsv(cards));
	assert.deepEqual(
		rows,
		cards.map((c) => header.map((column) => String(c[column as keyof CardEntry]))),
	);
});

test('the Moxfield export reads back with the same count, name, set code, collector number and foil', () => {
	const random = seeded(1);
	// Trimmed: the importer trims every field, and whether a space or line break at either end
	// should survive is not settled.
	const label = () => text(random).trim();
	// 41: the fewest cards with which seed 1 puts a comma, a quote, a CR, a LF and non-ASCII text
	// in each of name, set code and number, leaves set code and number empty, and has foil both ways.
	const wanted = Array.from({ length: 41 }, () => ({
		count: 1 + random(9999),
		name: label() || '稲妻', // a card always has a name
		set_code: label(),
		collector_number: label(),
		foil: random(2) === 1,
	}));
	const rows = parseMoxfieldCsv(libraryToMoxfieldCsv(wanted.map(card)));
	assert.deepEqual(
		rows.map(({ count, name, set_code, collector_number, foil }) => ({
			count,
			name,
			set_code,
			collector_number,
			foil,
		})),
		wanted,
	);
});
