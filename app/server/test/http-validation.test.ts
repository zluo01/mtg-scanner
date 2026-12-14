/** What the API accepts and refuses: card ids, update bodies, image types, query parameters. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import sharp from 'sharp';
import type {
	AddCardResponse,
	CardResponse,
	HealthResponse,
	IdentifyResponse,
	SearchResponse,
} from '../../shared/api.ts';
import { parseUpdateRequest } from '../src/app.ts';
import type { StoredCard } from '../src/db.ts';
import { preprocess } from '../src/embedder.ts';
import type { CardIdentifier } from '../src/identify.ts';
import { CardCatalog } from '../src/metadata.ts';
import { FAKE_JPEG, meta } from './helpers.ts';
import { harness } from './http-harness.ts';

const INVALID_ID = { error: 'Invalid card_id', status: 400 };

test('a card id is taken as sent, up to 64 letters, digits, - and _ and matched exactly, and anything else is refused on every route that takes one', async () => {
	const h = await harness();
	try {
		// Valid first character, then a path: must not reach the scans directory.
		const traversal = await h.image('/api/cards?card_id=abc%2F..%2Fx&scryfall_id=sf-bolt');
		assert.equal(traversal.status, 400);
		assert.deepEqual(await traversal.json(), INVALID_ID);
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), []);

		// No id, an empty id and a dot segment, which only the query can carry.
		for (const query of ['', 'card_id=&', 'card_id=..&']) {
			const res = await h.image(`/api/cards?${query}scryfall_id=sf-bolt`);
			assert.equal(res.status, 400, `POST ?${query}`);
			assert.deepEqual(await res.json(), INVALID_ID, `POST ?${query}`);
		}
		// A dot (a photo's extension among them), a slash and a path out, a space, 65 characters, a
		// leading - or _; and what is not a letter, digit, - or _ of ASCII: a letter with an accent, first
		// or later, a semicolon, a NUL.
		const notIds = ['a.b', 'a.jpg', 'abc.jpg', 'a/b', 'x/y', '../x', '../scans/x', '../../cards', 'a b', ' '];
		for (const id of [...notIds, 'a'.repeat(65), '-abc', '-x', '_abc', 'é', 'aé', 'abc;rm', 'abc\0']) {
			const url = `/api/cards/${encodeURIComponent(id)}`;
			const responses = {
				POST: await h.image(`/api/cards?card_id=${encodeURIComponent(id)}&scryfall_id=sf-bolt`),
				GET: await h.app.request(url),
				PUT: await h.json('PUT', url, {}),
				DELETE: await h.app.request(url, { method: 'DELETE' }),
			};
			for (const [method, res] of Object.entries(responses)) {
				assert.equal(res.status, 400, `${method} ${JSON.stringify(id)}`);
				assert.deepEqual(await res.json(), INVALID_ID, `${method} ${JSON.stringify(id)}`);
			}
		}
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), []);

		// 64 characters is still an id: the card is looked up, and is not there; nor is nope-123.
		const longest = 'a'.repeat(64);
		for (const id of [longest, 'nope-123']) {
			const get = await h.app.request(`/api/cards/${id}`);
			assert.equal(get.status, 404, id);
			assert.deepEqual(await get.json(), { error: 'Card not found', status: 404 }, id);
		}
		assert.equal((await h.json('PUT', `/api/cards/${longest}`, {})).status, 404);
		assert.equal((await h.app.request(`/api/cards/${longest}`, { method: 'DELETE' })).status, 404);
		assert.equal((await h.add(longest)).status, 201);
		const got = await h.app.request(`/api/cards/${longest}`);
		assert.deepEqual([got.status, ((await got.json()) as CardResponse).card.card_id], [200, longest]);
		// The card's address with a slash after it is not the card's: refused, and the card is unchanged.
		const slashed = `/api/cards/${longest}/`;
		const put = await h.json('PUT', slashed, { name: 'Renamed' });
		assert.ok(!put.ok, `PUT ${slashed}: ${put.status}`);
		const del = await h.app.request(slashed, { method: 'DELETE' });
		assert.ok(!del.ok, `DELETE ${slashed}: ${del.status}`);
		assert.equal(h.cards.get(longest)?.name, 'Lightning Bolt');

		// An id is matched exactly: the card's letters in upper case are another id, which no card has.
		const upper = `/api/cards/${longest.toUpperCase()}`;
		const asked = {
			GET: await h.app.request(upper),
			PUT: await h.json('PUT', upper, { name: 'Renamed' }),
			DELETE: await h.app.request(upper, { method: 'DELETE' }),
		};
		for (const [method, res] of Object.entries(asked)) assert.equal(res.status, 404, `${method} ${upper}`);
		assert.deepEqual(await asked.GET.json(), { error: 'Card not found', status: 404 }, `GET ${upper}`);
		const kept = h.cards.get(longest);
		assert.deepEqual([kept?.name, kept?.count], ['Lightning Bolt', 1], 'the card is unchanged');
		assert.equal(existsSync(h.images.pathFor(longest)), true, 'and keeps its photo');

		// An id in upper case is an id like any other: added, the card answers under the letters sent, and
		// the same letters in lower case are another id.
		const uuid = '3F2B8C1E-7D4A-4C1B-9E2F-0A1B2C3D4E5F';
		const added = await h.add(uuid, true); // foil: a card of its own beside the non-foil one
		assert.equal(added.status, 201);
		assert.equal(((await added.json()) as AddCardResponse).card.card_id, uuid);
		const asSent = await h.app.request(`/api/cards/${uuid}`);
		assert.deepEqual([asSent.status, ((await asSent.json()) as CardResponse).card.card_id], [200, uuid]);
		const lower = await h.app.request(`/api/cards/${uuid.toLowerCase()}`);
		assert.deepEqual([lower.status, await lower.json()], [404, { error: 'Card not found', status: 404 }]);

		// A card that was deleted is not there any more.
		assert.equal((await h.app.request(`/api/cards/${uuid}`, { method: 'DELETE' })).status, 200);
		const deleted = await h.app.request(`/api/cards/${uuid}`);
		assert.deepEqual([deleted.status, await deleted.json()], [404, { error: 'Card not found', status: 404 }]);
	} finally {
		await h.cleanup();
	}
});

test('parseUpdateRequest keeps the six client fields, trims the name and reads an empty label as null', () => {
	assert.deepEqual(parseUpdateRequest({}), {});
	assert.deepEqual(
		parseUpdateRequest({
			scryfall_id: 'sf-x',
			name: 'Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: true,
			count_change: 1,
		}),
		{
			scryfall_id: 'sf-x',
			name: 'Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: true,
			count_change: 1,
		},
	);
	assert.deepEqual(parseUpdateRequest({ name: '  Bolt  ' }), { name: 'Bolt' });
	assert.deepEqual(parseUpdateRequest({ set_code: '' }), { set_code: null });
	assert.deepEqual(parseUpdateRequest({ collector_number: null, foil: false }), {
		collector_number: null,
		foil: false,
	});
	assert.deepEqual(parseUpdateRequest({ count_change: -1 }), { count_change: -1 });
	// Fields the server owns, printing attributes, and a whole count, never reach the patch.
	assert.deepEqual(
		parseUpdateRequest({
			created_at: '2001-01-01T00:00:00.000Z',
			updated_at: '2001-01-01T00:00:00.000Z',
			card_id: 'other',
			artist: 'Nobody',
			has_photo: false,
			count: 2,
			count_change: 1,
		}),
		{ count_change: 1 },
	);
});

test('parseUpdateRequest refuses values of the wrong type or out of range with a 400', () => {
	const refused: [body: Record<string, unknown>, message: string][] = [
		[{ name: 5 }, 'name must be a non-empty string'],
		[{ name: '   ' }, 'name must be a non-empty string'],
		[{ name: null }, 'name must be a non-empty string'],
		// One copy more or one fewer, and nothing else: not more copies either way, nor 1 in another type.
		[{ count_change: 2 }, 'count_change must be 1 or -1'],
		[{ count_change: -2 }, 'count_change must be 1 or -1'],
		[{ count_change: 0 }, 'count_change must be 1 or -1'],
		[{ count_change: '1' }, 'count_change must be 1 or -1'],
		[{ count_change: true }, 'count_change must be 1 or -1'],
		[{ count_change: [1] }, 'count_change must be 1 or -1'],
		[{ count_change: null }, 'count_change must be 1 or -1'],
		[{ foil: null }, 'foil must be a boolean'],
		// A card cannot be left without a printing.
		[{ scryfall_id: 5 }, 'scryfall_id must be a non-empty string'],
		[{ scryfall_id: null }, 'scryfall_id must be a non-empty string'],
		[{ scryfall_id: '' }, 'scryfall_id must be a non-empty string'],
		[{ set_code: 5 }, 'set_code must be a string or null'],
	];
	for (const [body, message] of refused) {
		assert.throws(
			() => parseUpdateRequest(body),
			(e: unknown) => e instanceof HTTPException && e.status === 400 && e.message === message,
			JSON.stringify(body),
		);
	}
});

test('PUT /api/cards/:id changes only what a client may change', async () => {
	const h = await harness();
	try {
		const before = ((await (await h.add('c1')).json()) as AddCardResponse).card;

		// Server-owned fields and printing attributes in the body are ignored.
		const res = await h.json('PUT', '/api/cards/c1', {
			created_at: '2001-01-01T00:00:00.000Z',
			updated_at: '2001-01-01T00:00:00.000Z',
			card_id: 'other',
			artist: 'Nobody',
			rarity: 'mythic',
			has_photo: false,
			count_change: 1,
		});
		assert.equal(res.status, 200);
		const { card } = (await res.json()) as CardResponse;
		assert.deepEqual(
			{ ...card, updated_at: null },
			{ ...before, count: 2, updated_at: null },
			'only the count changed',
		);
		assert.notEqual(card.updated_at, '2001-01-01T00:00:00.000Z');
		assert.equal((await h.app.request('/api/cards/other')).status, 404);

		// Such fields alone, and one no card has: nothing about the card changes.
		const only = await h.json('PUT', '/api/cards/c1', {
			card_id: 'other-id',
			created_at: '2000-01-01T00:00:00.000Z',
			updated_at: '2000-01-01T00:00:00.000Z',
			has_photo: false,
			rarity: 'common',
			artist: 'Somebody',
			extra: 1,
		});
		assert.equal(only.status, 200);
		assert.deepEqual(((await only.json()) as CardResponse).card, card);
		assert.equal(h.cards.get('other-id'), null);

		// An empty patch is accepted and changes no field of the card.
		const empty = await h.json('PUT', '/api/cards/c1', {});
		assert.equal(empty.status, 200);
		const same = ((await empty.json()) as CardResponse).card;
		assert.deepEqual({ ...same, updated_at: null }, { ...card, updated_at: null });
	} finally {
		await h.cleanup();
	}
});

test('PUT /api/cards/:id changes the card to a printing the index knows, with its name, set, number, foil and a copy more, all in one request, and back', async () => {
	const chain = meta({
		scryfall_id: 'sf-chain',
		name: 'Chain Lightning',
		set_code: 'leg',
		collector_number: '1',
		artist: 'Sandra Everingham',
	});
	const h = await harness({ catalog: new CardCatalog([meta(), chain]) });
	try {
		await h.add('c1');
		const six = (c: StoredCard | null) =>
			c && [c.scryfall_id, c.name, c.set_code, c.collector_number, c.foil, c.count];
		const put = async (body: Record<string, unknown>) => {
			const res = await h.json('PUT', '/api/cards/c1', body);
			assert.equal(res.status, 200, JSON.stringify(body));
			return ((await res.json()) as CardResponse).card;
		};

		// Onto a printing + foil no card holds, so the card itself changes; the count moves by the copy sent.
		const there = await put({
			scryfall_id: 'sf-chain',
			name: 'Chain Lightning',
			set_code: 'leg',
			collector_number: '1',
			foil: true,
			count_change: 1,
		});
		assert.deepEqual(six(there), ['sf-chain', 'Chain Lightning', 'leg', '1', true, 2]);
		assert.equal(there.card_id, 'c1');
		assert.equal(there.artist, 'Sandra Everingham', 'the attributes follow the printing');
		assert.deepEqual(six(h.cards.get('c1')), six(there), 'as stored');

		const back = await put({
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: false,
			count_change: -1,
		});
		assert.deepEqual(six(back), ['sf-bolt', 'Lightning Bolt', 'm11', '146', false, 1]);
		assert.equal(back.artist, 'Christopher Rush');
		assert.deepEqual(six(h.cards.get('c1')), six(back), 'as stored');
	} finally {
		await h.cleanup();
	}
});

test('PUT /api/cards/:id refuses a printing the index does not know', async () => {
	const h = await harness();
	try {
		await h.add('c1');
		const before = h.cards.get('c1');
		// A made-up id, and the card's own printing (sf-bolt) upper-cased or with a space in front.
		for (const scryfall_id of ['sf-unknown', 'SF-BOLT', ' sf-bolt']) {
			const res = await h.json('PUT', '/api/cards/c1', { scryfall_id });
			assert.equal(res.status, 400, scryfall_id);
			assert.deepEqual(
				await res.json(),
				{ error: `Unknown printing ${scryfall_id}`, status: 400 },
				scryfall_id,
			);
		}
		// Sent with a copy more, the whole change is refused: the count is not taken either.
		const withCount = await h.json('PUT', '/api/cards/c1', { scryfall_id: 'sf-unknown', count_change: 1 });
		assert.deepEqual(
			[withCount.status, await withCount.json()],
			[400, { error: 'Unknown printing sf-unknown', status: 400 }],
		);
		assert.deepEqual(h.cards.get('c1'), before, 'the card is unchanged');
		const { card } = (await (await h.app.request('/api/cards/c1')).json()) as CardResponse;
		assert.equal(card.scryfall_id, 'sf-bolt');
	} finally {
		await h.cleanup();
	}
});

/**
 * An identifier real up to the model: the bytes are decoded and preprocessed as the server does, and the one
 * card is always the match.
 */
function decodingIdentifier(): CardIdentifier {
	return {
		indexed: 1,
		async identify(image) {
			await preprocess(image);
			return [{ card: meta(), similarity: 1 }];
		},
	};
}

/** Bytes from a fixed seed, so every run sends the same body. */
function seededBytes(length: number, seed = 1): Buffer {
	const out = Buffer.alloc(length);
	for (let i = 0; i < length; i++) {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		out[i] = seed >> 16;
	}
	return out;
}

/** A JPEG of noise, width x height, at the quality given: detail that does not compress. */
const noiseJpeg = (width: number, height: number, quality: number) =>
	sharp(seededBytes(width * height * 3), { raw: { width, height, channels: 3 } })
		.jpeg({ quality })
		.toBuffer();

/** A small real JPEG. */
const smallJpeg = () =>
	sharp({ create: { width: 8, height: 8, channels: 3, background: '#808080' } })
		.jpeg()
		.toBuffer();

test('a scan body must be JPEG or PNG; anything else, or no type, is a 400', async () => {
	const h = await harness();
	try {
		for (const type of ['image/jpeg', 'image/png', 'IMAGE/JPEG; charset=binary']) {
			assert.equal((await h.find(FAKE_JPEG, type)).status, 200, type);
			assert.equal((await h.identify(FAKE_JPEG, type)).status, 200, type);
		}
		const refused = { error: 'Body must be image/jpeg or image/png', status: 400 };
		const jpeg = new Uint8Array(await smallJpeg());
		// A real JPEG sent as another image type, under the names some software gives JPEG (image/jpg,
		// image/pjpeg), as a wildcard, and as types that are not images.
		for (const type of [
			'image/webp',
			'image/heic',
			'image/jpg',
			'image/pjpeg',
			'image/*',
			'application/octet-stream',
			'text/plain',
			'multipart/form-data',
			'application/json',
		]) {
			// To be found, to be identified, and to be added (nothing is stored).
			const answers = {
				find: await h.find(jpeg, type),
				identify: await h.identify(jpeg, type),
				add: await h.add('c1', false, 'sf-bolt', jpeg, type),
			};
			for (const [route, res] of Object.entries(answers)) {
				assert.equal(res.status, 400, `${route} ${type}`);
				assert.deepEqual(await res.json(), refused, `${route} ${type}`);
			}
		}
		// A real JPEG sent with no content-type header at all.
		for (const url of ['/api/find', '/api/identify', '/api/cards?card_id=c1&scryfall_id=sf-bolt']) {
			const untyped = await h.app.request(url, { method: 'POST', body: jpeg });
			assert.equal(untyped.status, 400, url);
			assert.deepEqual(await untyped.json(), refused, url);
		}
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), []);
		assert.equal((await h.add('c1', false, 'sf-bolt', FAKE_JPEG, 'image/png')).status, 201);
	} finally {
		await h.cleanup();
	}
});

test('POST /api/identify answers 400 when the image cannot be decoded, a JPEG cut off included, and logs it as a refusal, not a failure', async (t) => {
	// The request lines go to `log`; anything else the server prints would go to the console.
	const lines: string[] = [];
	// (dir and dirxml write by themselves, past the other five; the rest of console goes through those.)
	const consoles = (['error', 'warn', 'log', 'info', 'debug', 'dir', 'dirxml'] as const).map(
		(name) => [name, t.mock.method(console, name, () => {})] as const,
	);
	const stderr = t.mock.method(process.stderr, 'write', () => true);
	// stdout carries the test runner's own messages, so it is watched, not replaced: no stack may pass.
	const stdout = t.mock.method(process.stdout, 'write');
	const h = await harness({ identifier: decodingIdentifier(), log: (line) => lines.push(line) });
	try {
		const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#808080' } })
			.jpeg()
			.toBuffer();
		const decoded = await h.identify(new Uint8Array(jpeg));
		assert.equal(decoded.status, 200);
		assert.equal(((await decoded.json()) as IdentifyResponse).candidates[0]?.scryfall_id, 'sf-bolt');

		// A 64 x 64 photo of noise: its headers end well inside the first 600 bytes, so each cut below
		// leaves a JPEG that starts right and stops short. (Without only its end marker, a JPEG whose
		// data happens to end cleanly can still be read in full; this one's cannot.)
		const noise = Buffer.alloc(64 * 64 * 3);
		for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 251;
		const photo = await sharp(noise, { raw: { width: 64, height: 64, channels: 3 } })
			.jpeg()
			.toBuffer();
		assert.equal((await h.identify(new Uint8Array(photo))).status, 200, 'the whole photo is read');
		const unreadable: [what: string, body: Uint8Array][] = [
			['text bytes', new TextEncoder().encode('This is a note, not a photo of a card.\n')],
			['the markers of a JPEG and nothing between them', FAKE_JPEG],
			['a JPEG cut in half', photo.subarray(0, Math.floor(photo.length / 2))],
			['its first 600 bytes', photo.subarray(0, 600)],
			['a JPEG without its end marker', photo.subarray(0, photo.length - 2)],
			['base64 text of a JPEG', new TextEncoder().encode(photo.toString('base64'))],
			['exactly 12 MiB of zeros: taken by the cap, then not an image', new Uint8Array(12 * 1024 * 1024)],
		];
		lines.length = 0;
		for (const [what, body] of unreadable) {
			const refused = await h.identify(new Uint8Array(body));
			assert.equal(refused.status, 400, what);
			assert.deepEqual(await refused.json(), { error: 'The image could not be read', status: 400 }, what);
		}
		// Each is logged as a refused request, one line, and nothing else is printed: no failure, no stack.
		assert.equal(lines.length, unreadable.length, lines.join('\n'));
		for (const line of lines) assert.match(line, /^POST \/api\/identify 400 \d+\.\dms$/);
		for (const [name, printed] of consoles) {
			assert.equal(printed.mock.callCount(), 0, `nothing written with console.${name}`);
		}
		assert.equal(stderr.mock.callCount(), 0, 'nothing written to stderr');
		const stacks = stdout.mock.calls.map((c) => String(c.arguments[0])).filter((s) => /\n\s+at /.test(s));
		assert.deepEqual(stacks, [], 'no stack written to stdout');
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), [], 'nothing stored');
	} finally {
		await h.cleanup();
	}
});

test('POST /api/identify reads every image a phone or a file can hold: PNG and JPEG, a single pixel, alpha, grey, CMYK, 16 bits, 12000 pixels a side, 12 MB of detail, and a body streamed without a length', async () => {
	const h = await harness({ identifier: decodingIdentifier() });
	try {
		const colour = { r: 200, g: 40, b: 40, alpha: 0.5 };
		const solid = (width: number, height: number, channels: 3 | 4 = 3) =>
			sharp({ create: { width, height, channels, background: colour } });
		const card = solid(40, 56);
		const grey = await card.clone().toColourspace('b-w').jpeg().toBuffer();
		const cmyk = await card.clone().toColourspace('cmyk').jpeg().toBuffer();
		const deep = await card.clone().toColourspace('rgb16').png().toBuffer();
		const detail = await noiseJpeg(2960, 2960, 100);
		// The fixtures are what they say.
		assert.equal((await sharp(grey).metadata()).channels, 1);
		assert.equal((await sharp(cmyk).metadata()).space, 'cmyk');
		assert.equal((await sharp(deep).metadata()).depth, 'ushort');
		assert.ok(detail.length > 12_000_000 && detail.length <= 12 * 1024 * 1024, `${detail.length} bytes`);
		const bodies: [what: string, type: string, body: Buffer][] = [
			['a PNG', 'image/png', await card.clone().png().toBuffer()],
			['a JPEG', 'image/jpeg', await card.clone().jpeg().toBuffer()],
			['a JPEG of one pixel', 'image/jpeg', await solid(1, 1).jpeg().toBuffer()],
			['a PNG of one pixel', 'image/png', await solid(1, 1).png().toBuffer()],
			['a PNG of 16 x 16 with alpha', 'image/png', await solid(16, 16, 4).png().toBuffer()],
			['a greyscale JPEG', 'image/jpeg', grey],
			['a CMYK JPEG', 'image/jpeg', cmyk],
			['a PNG of 16 bits a channel', 'image/png', deep],
			['a JPEG of 12000 x 12000', 'image/jpeg', await solid(12000, 12000).jpeg().toBuffer()],
			['a JPEG of 2960 x 2960 noise, near the 12 MiB cap', 'image/jpeg', detail],
		];
		for (const [what, type, body] of bodies) {
			const res = await h.identify(new Uint8Array(body), type);
			assert.equal(res.status, 200, what);
			assert.equal(((await res.json()) as IdentifyResponse).candidates[0]?.scryfall_id, 'sf-bolt', what);
		}
		// A JPEG streamed in two pieces, with no Content-Length.
		const jpeg = await card.clone().jpeg().toBuffer();
		const stream = new ReadableStream({
			start(controller) {
				controller.enqueue(new Uint8Array(jpeg.subarray(0, 100)));
				controller.enqueue(new Uint8Array(jpeg.subarray(100)));
				controller.close();
			},
		});
		const streamed = await h.app.request('/api/identify', {
			method: 'POST',
			body: stream,
			headers: { 'content-type': 'image/jpeg' },
			duplex: 'half',
		} as RequestInit);
		assert.equal(streamed.status, 200, 'streamed');
		assert.equal(((await streamed.json()) as IdentifyResponse).candidates[0]?.scryfall_id, 'sf-bolt');
		assert.equal(h.cards.count(), 0);
	} finally {
		await h.cleanup();
	}
});

test('PUT /api/cards/:id stores a name as sent, trimmed, in any script and of 60 KiB, and refuses one that is blank or not a string, leaving the card as it was', async () => {
	const h = await harness();
	try {
		await h.add('c1');
		const long = 'x'.repeat(60 * 1024);
		const names: [sent: string, stored: string][] = [
			['Lightning', 'Lightning'],
			['  Spaced  ', 'Spaced'],
			['é ☃ 日本', 'é ☃ 日本'],
			['Æther Vial', 'Æther Vial'],
			[long, long],
		];
		for (const [sent, stored] of names) {
			const res = await h.json('PUT', '/api/cards/c1', { name: sent });
			assert.equal(res.status, 200, sent.slice(0, 20));
			assert.equal(((await res.json()) as CardResponse).card.name, stored);
			assert.equal(h.cards.get('c1')?.name, stored);
		}
		const before = h.cards.get('c1');
		for (const name of ['', '   ', null, 5]) {
			const res = await h.json('PUT', '/api/cards/c1', { name });
			assert.deepEqual(
				[res.status, await res.json()],
				[400, { error: 'name must be a non-empty string', status: 400 }],
				JSON.stringify(name),
			);
		}
		assert.deepEqual(h.cards.get('c1'), before, 'the card is unchanged');
	} finally {
		await h.cleanup();
	}
});

test('POST /api/cards: foil is 1, 0 or left out; any other value is a 400 and nothing is stored', async () => {
	const h = await harness();
	try {
		const post = (id: string, query: string) =>
			h.image(`/api/cards?card_id=${id}&scryfall_id=sf-bolt${query}`);
		for (const query of ['&foil=01', '&foil=true', '&foil=yes', '&foil=', '&foil=2', '&foil=-1']) {
			const res = await post('r1', query);
			assert.equal(res.status, 400, query);
			assert.deepEqual(await res.json(), { error: 'foil must be "0" or "1"', status: 400 }, query);
		}
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), []);

		const foilOf = async (id: string, query: string) => {
			const res = await post(id, query);
			assert.equal(res.status, 201, query);
			return ((await res.json()) as AddCardResponse).card.foil;
		};
		assert.equal(await foilOf('f1', '&foil=1'), true);
		assert.equal(await foilOf('n1', '&foil=0'), false);
		assert.equal(await foilOf('n2', ''), false);

		// The printing now held, foil and not: the same values are refused, and neither card changes.
		const held = h.cards.list();
		for (const query of ['&foil=01', '&foil=true', '&foil=yes', '&foil=', '&foil=2', '&foil=-1']) {
			const res = await post('r2', query);
			assert.deepEqual(
				[res.status, await res.json()],
				[400, { error: 'foil must be "0" or "1"', status: 400 }],
			);
		}
		assert.deepEqual(h.cards.list(), held);
		assert.equal(existsSync(h.images.pathFor('r2')), false);
	} finally {
		await h.cleanup();
	}
});

test('GET /api/search trims q before the two-character minimum', async () => {
	const h = await harness();
	try {
		const short = await h.app.request('/api/search?q=%20l%20');
		assert.equal(short.status, 400);
		assert.deepEqual(await short.json(), { error: 'q must be at least 2 characters', status: 400 });
		assert.equal((await h.app.request('/api/search?q=%20li%20')).status, 200);
		// A set + number with spaces around it finds the printing, as the library search would.
		const padded = await h.app.request('/api/search?q=%20%20%20m11%20146%20%20%20');
		assert.equal(padded.status, 200);
		assert.equal(((await padded.json()) as SearchResponse).cards[0]?.scryfall_id, 'sf-bolt');
		// A set code and a space, with no number: trimmed to "m11", which is no set + number, and no card
		// is named so.
		const setOnly = await h.app.request('/api/search?q=m11%20');
		assert.deepEqual([setOnly.status, await setOnly.json()], [200, { cards: [] }]);
	} finally {
		await h.cleanup();
	}
});

test('health reports the number of library rows', async () => {
	const h = await harness();
	try {
		const size = async () =>
			((await (await h.app.request('/api/health')).json()) as HealthResponse).library_size;
		await h.add('c1');
		assert.equal(await size(), 1);
		await h.add('c2', true);
		assert.equal(await size(), 2);
		// A second scan of an owned printing adds a copy, not a row; so does an import of copies of the
		// printing, foil and not foil.
		await h.add('c3');
		assert.equal(await size(), 2);
		const imported = await h.app.request('/api/import?mode=add', {
			method: 'POST',
			body: 'Count,Name,Edition,Collector Number,Foil\n3,Lightning Bolt,m11,146,\n2,Lightning Bolt,m11,146,foil\n',
			headers: { 'content-type': 'text/csv' },
		});
		assert.equal(imported.status, 200);
		assert.deepEqual(
			h.cards
				.list()
				.map((c) => [c.foil, c.count])
				.sort((a, b) => Number(a[0]) - Number(b[0])),
			[
				[false, 5],
				[true, 3],
			],
		);
		assert.equal(await size(), 2);
	} finally {
		await h.cleanup();
	}
	// Two cards whose printing the index no longer holds and one it holds: three rows of the library.
	const g = await harness();
	try {
		await g.add('known');
		const gone: [card_id: string, scryfall_id: string][] = [
			['gone-1', 'sf-dropped'],
			['gone-2', 'sf-dropped-too'],
		];
		for (const [card_id, scryfall_id] of gone) {
			g.cards.insert({
				card_id,
				scryfall_id,
				name: 'Old Promo',
				set_code: 'pold',
				collector_number: '7',
				foil: false,
			});
		}
		assert.deepEqual(await (await g.app.request('/api/health')).json(), {
			ok: true,
			cards_indexed: 1,
			library_size: 3,
		});
	} finally {
		await g.cleanup();
	}
});
