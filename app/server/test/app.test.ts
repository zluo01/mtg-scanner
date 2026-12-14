import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type {
	AddCardResponse,
	CardResponse,
	HealthResponse,
	IdentifyResponse,
	ImportResponse,
	LibraryResponse,
	SearchResponse,
} from '../../shared/api.ts';
import { CardStore } from '../src/db.ts';
import { badRequest } from '../src/errors.ts';
import { OnnxCardIdentifier } from '../src/identify.ts';
import { ImageStore } from '../src/images.ts';
import { CardCatalog } from '../src/metadata.ts';
import { CUT_OUT, FAKE_JPEG, fixedFinder, fixedIdentifier, meta, oldDatabase, tempDir } from './helpers.ts';
import { harness } from './http-harness.ts';

/**
 * The attributes of a printing that the server adds to a stored card when it answers one. Every printing
 * here is held as one row: it has one face, so `face_names` is null.
 */
const attributesOf = (m: ReturnType<typeof meta>) => {
	const { artist, type_line, rarity, set_name, colors, mana_value, released_at } = m;
	return { artist, type_line, rarity, set_name, colors, mana_value, released_at, face_names: null };
};

test('health and empty library', async () => {
	const h = await harness();
	try {
		const health = (await (await h.app.request('/api/health')).json()) as HealthResponse;
		assert.deepEqual(health, { ok: true, cards_indexed: 1, library_size: 0 });
		const lib = (await (await h.app.request('/api/library')).json()) as LibraryResponse;
		assert.deepEqual(lib, { cards: [] });
	} finally {
		await h.cleanup();
	}

	// cards_indexed counts printings, not index rows: a two-faced printing has a row for each face, and
	// a renumbered one a row for each number it has had.
	const rows = [
		meta({ scryfall_id: 'sf-dfc', name: 'Fell the Profane' }),
		meta({ scryfall_id: 'sf-dfc', name: 'Fell Mire' }),
		meta(),
		meta({ collector_number: '146a' }),
	];
	// The identifier counts from the index's metadata; nothing is scanned, so its scanner finds nothing.
	const faced = await harness({
		identifier: new OnnxCardIdentifier(async () => [], rows.length, rows),
		catalog: new CardCatalog(rows),
	});
	try {
		const health = (await (await faced.app.request('/api/health')).json()) as HealthResponse;
		assert.equal(health.cards_indexed, 2, 'four index rows, two printings');
	} finally {
		await faced.cleanup();
	}
});

test('identify -> add -> library -> update -> delete round trip', async () => {
	const h = await harness();
	try {
		const idRes = await h.identify();
		assert.equal(idRes.status, 200);
		const found = (await idRes.json()) as IdentifyResponse;
		assert.equal(found.confidence, 'CONFIDENT');
		assert.equal(found.candidates[0]?.scryfall_id, 'sf-bolt');
		// Nothing is stored until the user confirms: no row and no photo.
		assert.equal(((await (await h.app.request('/api/health')).json()) as HealthResponse).library_size, 0);
		assert.deepEqual(await readdir(h.images.dir), []);

		const res = await h.add('c1');
		assert.equal(res.status, 201);
		const added = (await res.json()) as AddCardResponse;
		assert.equal(added.merged, false);
		assert.equal(added.card.card_id, 'c1');
		assert.equal(added.card.name, 'Lightning Bolt');
		assert.equal(added.card.has_photo, true);

		const photo = await h.app.request('/scans/c1.jpg');
		assert.equal(photo.status, 200);
		assert.equal(photo.headers.get('cache-control'), 'private, max-age=0, must-revalidate');
		assert.deepEqual(new Uint8Array(await photo.arrayBuffer()), FAKE_JPEG);

		const lib = (await (await h.app.request('/api/library')).json()) as LibraryResponse;
		assert.equal(lib.cards.length, 1);

		const upd = await h.json('PUT', '/api/cards/c1', { count_change: 1, foil: true });
		assert.equal(upd.status, 200);
		const updated = (await upd.json()) as CardResponse;
		assert.equal(updated.card.count, 2);
		assert.equal(updated.card.foil, true);
		assert.equal(updated.card.name, 'Lightning Bolt');

		const got = (await (await h.app.request('/api/cards/c1')).json()) as CardResponse;
		assert.equal(got.card.count, 2);

		const del = await h.app.request('/api/cards/c1', { method: 'DELETE' });
		assert.equal(del.status, 200);
		assert.equal((await h.app.request('/scans/c1.jpg')).status, 404);
		assert.equal((await h.app.request('/api/cards/c1')).status, 404);
		assert.equal((await h.app.request('/api/cards/c1', { method: 'DELETE' })).status, 404);
	} finally {
		await h.cleanup();
	}
});

test("POST /api/identify answers the five best hits, best first, each with its public fields, and the best one's similarity and confidence; nothing is stored", async () => {
	// Seven hits, each field its own, and only the best one CONFIDENT.
	const hits = [0.9, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35].map((similarity, i) => ({
		card: meta({
			scryfall_id: `hit-${i}`,
			name: `Card ${i}`,
			set_code: `s${i}`,
			collector_number: `${i + 1}`,
			artist: `Artist ${i}`,
			filename: `hit-${i}.jpg`,
		}),
		similarity,
	}));
	const h = await harness({ identifier: fixedIdentifier(hits) });
	try {
		const res = await h.identify(FAKE_JPEG, 'image/jpeg');
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), {
			confidence: 'CONFIDENT',
			similarity: 0.9,
			candidates: hits.slice(0, 5).map(({ card, similarity }) => ({
				scryfall_id: card.scryfall_id,
				name: card.name,
				set_code: card.set_code,
				collector_number: card.collector_number,
				artist: card.artist,
				similarity,
			})),
		});
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), []);
	} finally {
		await h.cleanup();
	}
});

test('POST /api/find answers the card cut out, as its JPEG, when one card is found, and how many when none or several are; the photo reaches the finder as sent; nothing is stored', async () => {
	const finder = fixedFinder({ found: 1, jpeg: CUT_OUT });
	const h = await harness({ finder });
	try {
		const one = await h.find(FAKE_JPEG, 'image/jpeg');
		assert.equal(one.status, 200);
		assert.equal(one.headers.get('content-type'), 'image/jpeg');
		assert.deepEqual(new Uint8Array(await one.arrayBuffer()), CUT_OUT);
		assert.deepEqual(finder.photos, [FAKE_JPEG]);
		for (const found of [0, 3]) {
			const res = await harness({ finder: fixedFinder({ found, jpeg: null }) });
			try {
				const answer = await res.find();
				assert.equal(answer.status, 200, `${found}`);
				assert.deepEqual(await answer.json(), { found }, `${found}`);
			} finally {
				await res.cleanup();
			}
		}
		// A photo the finder cannot read: its refusal, as every refusal is answered.
		const refusing = await harness({
			finder: {
				find: async () => {
					throw badRequest('The image could not be read');
				},
			},
		});
		try {
			const refused = await refusing.find();
			assert.equal(refused.status, 400);
			assert.deepEqual(await refused.json(), { error: 'The image could not be read', status: 400 });
		} finally {
			await refusing.cleanup();
		}
		assert.equal(h.cards.count(), 0);
		assert.deepEqual(await readdir(h.images.dir), []);
	} finally {
		await h.cleanup();
	}
});

test('identify and add validation', async () => {
	const h = await harness();
	try {
		assert.equal((await h.identify(FAKE_JPEG, 'text/plain')).status, 400);
		// An empty body, and no body at all, as image/jpeg: nothing to read.
		for (const init of [{ body: new Uint8Array(0) }, {}]) {
			const res = await h.app.request('/api/identify', {
				method: 'POST',
				headers: { 'content-type': 'image/jpeg' },
				...init,
			});
			assert.equal(res.status, 400, init.body ? 'empty' : 'no body');
			assert.deepEqual(await res.json(), { error: 'Empty image body', status: 400 });
		}
		const noId = await h.image('/api/cards?scryfall_id=sf-bolt&foil=0');
		assert.equal(noId.status, 400, 'card_id required');
		assert.deepEqual(await noId.json(), { error: 'Invalid card_id', status: 400 });
		assert.equal((await h.add('../etc/passwd')).status, 400);
		assert.equal((await h.add('c1', false, 'sf-bolt', FAKE_JPEG, 'text/plain')).status, 400);
		const empty = await h.add('c1', false, 'sf-bolt', new Uint8Array(0));
		assert.deepEqual(await empty.json(), { error: 'Empty image body', status: 400 });
		assert.equal(h.cards.get('c1'), null, 'no card stored');
		assert.equal(existsSync(h.images.pathFor('c1')), false, 'and no photo');
		// The printing must be one the index holds, exactly: not a made-up id, nor a real one (sf-bolt)
		// upper-cased or with a space in front.
		for (const printing of ['sf-unknown', 'SF-BOLT', ' sf-bolt', '../../cards.db']) {
			const unknown = await h.add('c1', false, encodeURIComponent(printing));
			assert.equal(unknown.status, 400, printing);
			assert.deepEqual(
				await unknown.json(),
				{ error: `Unknown printing ${printing}`, status: 400 },
				printing,
			);
		}
		assert.equal(h.cards.count(), 0, 'no printing the index does not know is stored');
		assert.deepEqual(await readdir(h.images.dir), [], 'nor a photo');
		assert.equal((await h.add('c1')).status, 201);
		// Errors carry the message the client shows, beside the status.
		const dupId = await h.add('c1');
		assert.equal(dupId.status, 409);
		assert.deepEqual(await dupId.json(), { error: 'Card c1 already exists', status: 409 });

		// A card is added as a printing: without one the scan is refused and nothing is stored.
		for (const url of ['/api/cards?card_id=u1&foil=1', '/api/cards?card_id=u1&scryfall_id=&foil=1']) {
			const noPrinting = await h.image(url);
			assert.equal(noPrinting.status, 400, url);
			assert.deepEqual(await noPrinting.json(), { error: 'scryfall_id is required', status: 400 }, url);
		}
		assert.equal(h.cards.get('u1'), null);
		assert.equal(existsSync(h.images.pathFor('u1')), false);
	} finally {
		await h.cleanup();
	}
});

test('update validation', async () => {
	const h = await harness();
	try {
		await h.add('c1');
		// The most copies a card may hold (in foil, so it is a card of its own).
		h.cards.insert({
			card_id: 'most',
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: true,
			count: 9999,
		});
		const before = [h.cards.get('c1'), h.cards.get('most')];
		const refused = async (id: string, body: unknown, error: string) => {
			const res = await h.json('PUT', `/api/cards/${id}`, body);
			assert.equal(res.status, 400, `${id} ${JSON.stringify(body)}`);
			assert.deepEqual(await res.json(), { error, status: 400 }, `${id} ${JSON.stringify(body)}`);
		};
		// The count moves one copy more or one fewer (the other values are the parse test's).
		for (const count_change of [0, 0.5])
			await refused('c1', { count_change }, 'count_change must be 1 or -1');
		// Nor out of 1 to 9999: one fewer than the only copy, one more than 9999.
		await refused('c1', { count_change: -1 }, 'Copies must stay between 1 and 9999');
		await refused('most', { count_change: 1 }, 'Copies must stay between 1 and 9999');
		assert.equal((await h.json('PUT', '/api/cards/c1', { name: '' })).status, 400);
		assert.equal((await h.json('PUT', '/api/cards/c1', { foil: 'yes' })).status, 400);
		assert.equal((await h.json('PUT', '/api/cards/c1', { set_code: 5 })).status, 400);
		// A body that is not JSON: not JSON at all, a key without quotes, JSON with more after it, an
		// empty body, and a form.
		const notJson: [body: string, type: string][] = [
			['{not json', 'application/json'],
			['{count: 2}', 'application/json'],
			['{"count_change": 1} x', 'application/json'],
			['', 'application/json'],
			['count=5', 'application/x-www-form-urlencoded'],
		];
		for (const [body, type] of notJson) {
			const res = await h.app.request('/api/cards/c1', {
				method: 'PUT',
				body,
				headers: { 'content-type': type },
			});
			assert.equal(res.status, 400, JSON.stringify(body));
			assert.deepEqual(await res.json(), { error: 'Request body must be valid JSON', status: 400 }, body);
		}
		// JSON that is not an object: null, an array, a string, a number.
		for (const body of [null, [1], 'x', 5]) await refused('c1', body, 'Request body must be a JSON object');
		assert.deepEqual([h.cards.get('c1'), h.cards.get('most')], before, 'no refused update changed a card');
		assert.equal((await h.json('PUT', '/api/cards/missing', { count_change: 1 })).status, 404);
		// Empty strings clear nullable fields.
		const cleared = (await (
			await h.json('PUT', '/api/cards/c1', { collector_number: '' })
		).json()) as CardResponse;
		assert.equal(cleared.card.collector_number, null);
		// A card cannot lose its printing, nor be given one that is not a string.
		const kept = h.cards.get('c1');
		for (const scryfall_id of [null, '', 42]) {
			const res = await h.json('PUT', '/api/cards/c1', { scryfall_id });
			assert.equal(res.status, 400, JSON.stringify(scryfall_id));
			assert.deepEqual(await res.json(), { error: 'scryfall_id must be a non-empty string', status: 400 });
		}
		assert.deepEqual(h.cards.get('c1'), kept, 'the card is unchanged');
	} finally {
		await h.cleanup();
	}
});

test('a second scan of the same printing folds into the first; edits fold too', async () => {
	const h = await harness();
	try {
		await h.add('old');
		const res = await h.add('new');
		assert.equal(res.status, 201);
		const dup = (await res.json()) as AddCardResponse;
		assert.equal(dup.merged, true);
		assert.equal(dup.card.card_id, 'old');
		assert.equal(dup.card.count, 2);
		assert.equal((await h.app.request('/api/cards/new')).status, 404);
		assert.equal(existsSync(h.images.pathFor('new')), false);
		assert.equal(((await (await h.app.request('/api/library')).json()) as LibraryResponse).cards.length, 1);

		// A foil copy is its own card until it is flipped to non-foil, then it folds.
		await h.add('shiny', true);
		const folded = (await (await h.json('PUT', '/api/cards/shiny', { foil: false })).json()) as CardResponse;
		assert.equal(folded.card.card_id, 'old');
		assert.equal(folded.card.count, 3);
		assert.equal((await h.app.request('/api/cards/shiny')).status, 404);
		assert.equal(
			existsSync(h.images.pathFor('shiny')),
			false,
			'the folded row’s photo is gone; old keeps its own',
		);
	} finally {
		await h.cleanup();
	}
});

test('POST /api/cards answers with the front-face name of a two-faced printing', async () => {
	// The index holds one row per face under the same id, front face first.
	const catalog = new CardCatalog([
		meta({ scryfall_id: 'sf-dfc', name: 'Fell the Profane' }),
		meta({ scryfall_id: 'sf-dfc', name: 'Fell Mire' }),
	]);
	const h = await harness({ catalog });
	try {
		const added = (await (await h.add('d1', false, 'sf-dfc')).json()) as AddCardResponse;
		assert.equal(added.card.name, 'Fell the Profane');
	} finally {
		await h.cleanup();
	}
});

test('search endpoint', async () => {
	const h = await harness();
	try {
		// No q, an empty one, one character (a letter; a letter of two bytes in UTF-8, one that decomposes
		// and one that does not; a symbol sent encoded: characters are counted, as sent), and a Q that is
		// not q.
		for (const query of ['', '?q=', '?q=a', '?q=l', '?q=%C3%A9', '?q=%C3%86', '?q=%23', '?Q=bolt']) {
			const refused = await h.app.request(`/api/search${query}`);
			assert.equal(refused.status, 400, query);
			assert.deepEqual(
				await refused.json(),
				{ error: 'q must be at least 2 characters', status: 400 },
				query,
			);
		}
		const res = (await (await h.app.request('/api/search?q=lightning')).json()) as SearchResponse;
		assert.deepEqual(
			res.cards.map((c) => c.name),
			['Lightning Bolt', 'Chain Lightning'],
		);
		const byNumber = (await (await h.app.request('/api/search?q=M11%20146')).json()) as SearchResponse;
		assert.equal(byNumber.cards[0]?.scryfall_id, 'sf-bolt');
	} finally {
		await h.cleanup();
	}
});

test('export returns a CSV attachment, in the app layout or Moxfield layout', async () => {
	const h = await harness();
	try {
		await h.add('c1');
		const res = await h.app.request('/api/export');
		assert.equal(res.status, 200);
		assert.match(res.headers.get('content-type') ?? '', /text\/csv/);
		assert.match(
			res.headers.get('content-disposition') ?? '',
			/attachment; filename="mtg-library-\d{4}-\d{2}-\d{2}\.csv"/,
		);
		const text = await res.text();
		assert.ok(text.startsWith('name,set_code,set_name,'));
		assert.ok(text.includes('Lightning Bolt,m11,Magic 2011,146,common,Christopher Rush,R,1,false,1,sf-bolt'));

		const mox = await h.app.request('/api/export?format=moxfield');
		assert.equal(mox.status, 200);
		assert.match(mox.headers.get('content-disposition') ?? '', /filename="moxfield-\d{4}-\d{2}-\d{2}\.csv"/);
		const lines = (await mox.text()).trimEnd().split('\n');
		assert.ok(lines[0]?.startsWith('"Count","Tradelist Count","Name","Edition"'));
		assert.ok(lines[1]?.startsWith('"1","1","Lightning Bolt","m11","Near Mint","English","",""'));
		// Exactly "full" or "moxfield": not another name for one (csv), nor one in another case. On a library
		// of two cards.
		await h.add('c2', true);
		for (const query of ['?format=xlsx', '?format=', '?format=csv', '?format=FULL']) {
			const refused = await h.app.request(`/api/export${query}`);
			assert.equal(refused.status, 400, query);
			assert.deepEqual(
				await refused.json(),
				{ error: 'format must be "full" or "moxfield"', status: 400 },
				query,
			);
		}
	} finally {
		await h.cleanup();
	}
});

test('import creates cards from a Moxfield CSV and reports what happened', async () => {
	const h = await harness();
	try {
		const csv =
			'"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"\r\n' +
			'"2","2","Lightning Bolt","m11","Near Mint","English","foil","","2026-09-01 00:24:01.653000","146","False","False",""\r\n' +
			'"1","1","Nope","zzz","Near Mint","English","","","2026-09-01 00:24:01.653000","1","False","False",""\r\n';
		const post = (body: string, query = '') =>
			h.app.request(`/api/import${query}`, { method: 'POST', body, headers: { 'content-type': 'text/csv' } });

		// Exactly "set" or "add": not another word, nor one in another case, nor none at all after the =;
		// a valid one-row file sent to an empty library stores nothing.
		const oneRow = csv.split('\r\n').slice(0, 2).join('\r\n');
		for (const query of ['?mode=merge', '?mode=foo', '?mode=', '?mode=SET']) {
			const refused = await post(oneRow, query);
			assert.deepEqual(
				[refused.status, await refused.json()],
				[400, { error: 'mode must be "set" or "add"', status: 400 }],
				query,
			);
			assert.equal(h.cards.count(), 0, `${query}: nothing stored`);
		}

		const res = await post(csv);
		assert.equal(res.status, 200);
		const result = (await res.json()) as ImportResponse;
		assert.deepEqual(result, { rows: 2, added: 1, updated: 0, unmatched: 1, unmatched_names: ['Nope'] });

		// The row the index does not know is reported and not stored.
		const lib = (await (await h.app.request('/api/library')).json()) as LibraryResponse;
		assert.equal(lib.cards.length, 1);
		const bolt = lib.cards.find((c) => c.scryfall_id === 'sf-bolt');
		assert.equal(bolt?.count, 2);
		assert.equal(bolt?.foil, true);
		assert.equal(bolt?.has_photo, false);
		assert.equal(bolt?.artist, 'Christopher Rush'); // enriched like any other card

		// Re-import in set mode changes nothing; add mode stacks.
		assert.deepEqual(((await (await post(csv)).json()) as ImportResponse).added, 0);
		await post(csv, '?mode=add');
		const after = (await (await h.app.request('/api/library')).json()) as LibraryResponse;
		assert.equal(after.cards.find((c) => c.scryfall_id === 'sf-bolt')?.count, 4);

		// A scan of the imported foil folds into it and gives it the photo.
		const scan = (await (await h.add('s1', true)).json()) as AddCardResponse;
		assert.equal(scan.merged, true);
		assert.equal(scan.card.count, 5);
		assert.equal(scan.card.has_photo, true);

		// The same refusals on a library that holds the file's card: the file is not read.
		for (const query of ['?mode=merge', '?mode=foo', '?mode=', '?mode=SET']) {
			const refused = await post(csv, query);
			assert.equal(refused.status, 400, query);
			assert.deepEqual(await refused.json(), { error: 'mode must be "set" or "add"', status: 400 }, query);
		}
		const kept = (await (await h.app.request('/api/library')).json()) as LibraryResponse;
		assert.equal(kept.cards.find((c) => c.scryfall_id === 'sf-bolt')?.count, 5, 'nothing stored');

		// The app's own Moxfield export, imported with no mode, is read in set mode: each card takes the
		// count it already has, so nothing changes, its dates included.
		const own = await (await h.app.request('/api/export?format=moxfield')).text();
		const again = await post(own);
		assert.deepEqual((await again.json()) as ImportResponse, {
			rows: 1,
			added: 0,
			updated: 1,
			unmatched: 0,
			unmatched_names: [],
		});
		assert.deepEqual((await (await h.app.request('/api/library')).json()) as LibraryResponse, kept);
		assert.equal((await post('   ')).status, 400);
		assert.equal((await post('a,b\n1,2\n')).status, 400);
		assert.equal((await post(csv.split('\r\n')[0] ?? '')).status, 400); // header only
	} finally {
		await h.cleanup();
	}
});

/** POST /api/import of a CSV body, with the query given. */
const importing = (h: Awaited<ReturnType<typeof harness>>, body: string, query = '') =>
	h.app.request(`/api/import${query}`, { method: 'POST', body, headers: { 'content-type': 'text/csv' } });

test('POST /api/import refuses a file with a row above 9999 copies and stores nothing of it, and takes a row of 9999', async () => {
	const h = await harness();
	try {
		const file = (count: string) =>
			`Count,Name,Edition,Collector Number,Foil\n${count},Inferno Titan,m11,146,\n`;
		for (const count of ['10000', '99999999999999999999']) {
			const res = await importing(h, file(count));
			assert.equal(res.status, 400, count);
			assert.deepEqual(
				await res.json(),
				{ error: 'Line 2: count must be a whole number between 1 and 9999', status: 400 },
				count,
			);
			assert.equal(h.cards.count(), 0, 'nothing stored');
		}
		const res = await importing(h, file('9999'), '?mode=set');
		assert.equal(res.status, 200);
		assert.deepEqual(
			h.cards.list().map((c) => [c.scryfall_id, c.count]),
			[['sf-bolt', 9999]],
		);
	} finally {
		await h.cleanup();
	}
});

test("POST /api/import reads a quoted name holding a comma, doubled quotes and a line break as one row, and the card takes its printing's name", async () => {
	const henzie = meta({
		scryfall_id: 'sf-henzie',
		name: 'Henzie "Toolbox" Torre',
		set_code: 'ncc',
		collector_number: '2',
	});
	const h = await harness({ catalog: new CardCatalog([meta(), henzie]) });
	try {
		const body =
			'Count,Name,Edition,Collector Number,Foil\n1,"Henzie ""Toolbox"" Torre, with\nnewline",ncc,2,\n';
		const res = await importing(h, body, '?mode=set');
		assert.equal(res.status, 200);
		assert.deepEqual((await res.json()) as ImportResponse, {
			rows: 1,
			added: 1,
			updated: 0,
			unmatched: 0,
			unmatched_names: [],
		});
		assert.deepEqual(
			h.cards.list().map((c) => [c.scryfall_id, c.name, c.count]),
			[['sf-henzie', 'Henzie "Toolbox" Torre', 1]],
		);
	} finally {
		await h.cleanup();
	}
});

test('POST /api/import adds a row whose Last Modified is no date (month 13) as of the import', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2031-05-06T07:08:09.000Z') });
	const h = await harness();
	try {
		const body =
			'Count,Name,Edition,Collector Number,Foil,Last Modified\n1,Inferno Titan,m11,146,,2026-13-01 00:00:00\n';
		assert.equal((await importing(h, body, '?mode=set')).status, 200);
		assert.deepEqual(
			h.cards.list().map((c) => [c.scryfall_id, c.created_at]),
			[['sf-bolt', '2031-05-06T07:08:09.000Z']],
		);
	} finally {
		await h.cleanup();
	}
});

test('POST /api/import that the database refuses part-way answers 500 and stores nothing of the file', async (t) => {
	t.mock.method(console, 'error', () => {});
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	// A database that refuses a card of set me2, the file's third row.
	CardStore.open(file).close();
	const raw = new DatabaseSync(file);
	raw.exec(`CREATE TRIGGER refuse_me2 BEFORE INSERT ON cards WHEN NEW.set_code = 'me2'
		BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`);
	raw.close();
	const cards = CardStore.open(file);
	const printing = (scryfall_id: string, set_code: string, collector_number: string) =>
		meta({ scryfall_id, name: scryfall_id, set_code, collector_number });
	const catalog = new CardCatalog([
		meta(),
		printing('sf-kor', 'zen', '21'),
		printing('sf-blc', 'blc', '76'),
		printing('sf-wings', 'me2', '199'),
	]);
	const h = await harness({ cards, catalog });
	try {
		const held = (
			card_id: string,
			scryfall_id: string,
			set_code: string,
			collector_number: string,
			count: number,
		) =>
			cards.insert({
				card_id,
				scryfall_id,
				name: scryfall_id,
				set_code,
				collector_number,
				foil: false,
				count,
			});
		held('titan', 'sf-bolt', 'm11', '146', 2);
		held('kor', 'sf-kor', 'zen', '21', 1);
		const before = cards.list();
		const body =
			'Count,Name,Edition,Collector Number,Foil\n5,Inferno Titan,m11,146,\n1,Blc,blc,76,\n1,Wings,me2,199,\n';
		const res = await importing(h, body, '?mode=add');
		assert.equal(res.status, 500);
		assert.deepEqual(cards.list(), before, 'm11 146 still x2, zen 21 x1, no blc 76');
	} finally {
		cards.close();
		await h.cleanup();
		await cleanup();
	}
});

test('a card whose printing the index no longer holds is still served and exported, without attributes', async () => {
	const h = await harness();
	try {
		// Stored when the index knew the printing; a later index does not.
		h.cards.insert({
			card_id: 'gone',
			scryfall_id: 'sf-dropped',
			name: 'Old Promo',
			set_code: 'pold',
			collector_number: '7',
			foil: false,
		});
		await h.images.write('gone', FAKE_JPEG);
		// The whole answer: the row as stored, with its name, set and number, the eight attributes null,
		// and its photo.
		const res = await h.app.request('/api/cards/gone');
		const card = { ...h.cards.get('gone'), name: 'Old Promo', set_code: 'pold', collector_number: '7' };
		assert.deepEqual(
			[res.status, await res.json()],
			[
				200,
				{
					card: {
						...card,
						artist: null,
						type_line: null,
						rarity: null,
						set_name: null,
						colors: null,
						mana_value: null,
						released_at: null,
						face_names: null,
						has_photo: true,
					},
				},
			],
		);
		// The export falls back to the stored name.
		const moxfield = await (await h.app.request('/api/export?format=moxfield')).text();
		assert.ok(moxfield.includes('"1","1","Old Promo","pold",'), moxfield);
	} finally {
		await h.cleanup();
	}
});

test('a card without a printing, which a database older than that rule may hold, is still listed, counted, served and exported', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	oldDatabase(file, [['old', null]]);
	const cards = CardStore.open(file);
	const h = await harness({ cards });
	try {
		await h.images.write('old', FAKE_JPEG);
		const lib = (await (await h.app.request('/api/library')).json()) as LibraryResponse;
		assert.deepEqual(
			lib.cards.map((c) => c.card_id),
			['old'],
		);
		const health = (await (await h.app.request('/api/health')).json()) as HealthResponse;
		assert.equal(health.library_size, 1, 'a row of the library like any other');
		// The whole answer: the row as it was written, no attributes, and its photo.
		const served = await h.app.request('/api/cards/old');
		const at = '2020-01-01T00:00:00.000Z';
		assert.deepEqual(
			[served.status, await served.json()],
			[
				200,
				{
					card: {
						card_id: 'old',
						scryfall_id: null,
						name: 'Old card',
						set_code: null,
						collector_number: null,
						foil: false,
						count: 1,
						created_at: at,
						updated_at: at,
						artist: null,
						type_line: null,
						rarity: null,
						set_name: null,
						colors: null,
						mana_value: null,
						released_at: null,
						face_names: null,
						has_photo: true,
					},
				},
			],
		);
		const full = await (await h.app.request('/api/export')).text();
		assert.ok(full.includes('\nOld card,'), full);
		const moxfield = await (await h.app.request('/api/export?format=moxfield')).text();
		assert.ok(moxfield.includes('"1","1","Old card",'), moxfield);
	} finally {
		cards.close();
		await h.cleanup();
		await cleanup();
	}
});

test('a card without a printing, which a database older than that rule may hold, can be given a printing, folds into the card that holds one and leaves it a photo, is refused a printing the index does not know, and is deleted with its photo, all through the routes', async () => {
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	// With a printing: t1 (m11 146, a photo of its own) and w1 (leg 1, none). Without: n1 to n5.
	oldDatabase(file, [
		['t1', 'sf-bolt'],
		['w1', 'sf-chain'],
		['n1', null],
		['n2', null],
		['n3', null],
		['n4', null],
		['n5', null],
	]);
	const cards = CardStore.open(file);
	const bolt = meta();
	const chain = meta({
		scryfall_id: 'sf-chain',
		name: 'Chain Lightning',
		set_code: 'leg',
		collector_number: '1',
	});
	const kor = meta({
		scryfall_id: 'sf-kor',
		name: 'Kor Outfitter',
		set_code: 'zen',
		collector_number: '21',
		artist: 'Kieran Yanner',
	});
	const catalog = new CardCatalog([bolt, chain, kor]);
	const h = await harness({ cards, catalog });
	const own = new Uint8Array([1, 2, 3]);
	const n1s = new Uint8Array([7, 8, 9]);
	try {
		await h.images.write('t1', own);
		await h.images.write('n1', n1s);
		await h.images.write('n5', FAKE_JPEG);
		const put = async (id: string, body: unknown) => {
			const res = await h.json('PUT', `/api/cards/${id}`, body);
			return [res.status, await res.json()] as const;
		};
		/** The whole answer for a card: the row as stored, its printing's attributes, and its photo. */
		const answer = (id: string, m: ReturnType<typeof meta>, has_photo: boolean) => [
			200,
			{ card: { ...cards.get(id), ...attributesOf(m), has_photo } },
		];

		// A printing no card holds: the row keeps its id and takes the printing, and its attributes.
		assert.deepEqual(await put('n4', { scryfall_id: 'sf-kor' }), answer('n4', kor, false));
		assert.deepEqual(
			[cards.get('n4')?.card_id, cards.get('n4')?.scryfall_id, cards.get('n4')?.count],
			['n4', 'sf-kor', 1],
		);

		// A printing another card holds: the row folds into that card, which keeps its own photo or, having
		// none, takes the row's.
		assert.deepEqual(await put('n2', { scryfall_id: 'sf-bolt' }), answer('t1', bolt, true));
		assert.deepEqual([cards.get('t1')?.scryfall_id, cards.get('t1')?.count], ['sf-bolt', 2]);
		assert.deepEqual(await put('n1', { scryfall_id: 'sf-chain' }), answer('w1', chain, true));
		assert.deepEqual([cards.get('w1')?.scryfall_id, cards.get('w1')?.count], ['sf-chain', 2]);
		assert.deepEqual([cards.get('n1'), cards.get('n2')], [null, null]);
		assert.deepEqual(new Uint8Array(await readFile(h.images.pathFor('t1'))), own, 't1 keeps its own');
		assert.deepEqual(new Uint8Array(await readFile(h.images.pathFor('w1'))), n1s, "w1 took n1's");

		// A printing the index does not know: refused, and the row keeps no printing.
		assert.deepEqual(await put('n3', { scryfall_id: 'sf-unknown' }), [
			400,
			{ error: 'Unknown printing sf-unknown', status: 400 },
		]);
		assert.equal(cards.get('n3')?.scryfall_id, null);

		// Deleted, photo and all.
		const del = await h.app.request('/api/cards/n5', { method: 'DELETE' });
		assert.deepEqual([del.status, await del.json()], [200, { success: true }]);
		assert.equal(cards.get('n5'), null);
		assert.deepEqual((await readdir(h.images.dir)).sort(), ['t1.jpg', 'w1.jpg']);
	} finally {
		cards.close();
		await h.cleanup();
		await cleanup();
	}
});

test('GET /api/cards/:id answers the card as stored, with every attribute of its printing and whether it has a photo', async () => {
	const h = await harness();
	try {
		// A card imported long ago, foil, three copies, no photo; and a card scanned now, with one.
		h.cards.insert({
			card_id: 'imp',
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: true,
			count: 3,
			created_at: '2020-01-01T00:00:00.000Z',
		});
		await h.add('scan');
		const attributes = attributesOf(meta());
		for (const [id, has_photo] of [
			['imp', false],
			['scan', true],
		] as const) {
			const res = await h.app.request(`/api/cards/${id}`);
			assert.equal(res.status, 200, id);
			assert.deepEqual(await res.json(), { card: { ...h.cards.get(id), ...attributes, has_photo } }, id);
		}
	} finally {
		await h.cleanup();
	}
});

test("after a start, has_photo is read from the photo folder: a photo put there by hand is the card's, one taken away is not", async () => {
	const h = await harness();
	try {
		await h.add('titan');
		h.cards.insert({
			card_id: 'wings',
			scryfall_id: 'sf-wings',
			name: 'Wings of Aesthir',
			set_code: 'me2',
			collector_number: '199',
			foil: false,
		});
		// While the server is stopped: titan's photo removed, one copied in for wings, which had none.
		await rm(h.images.pathFor('titan'));
		await writeFile(path.join(h.images.dir, 'wings.jpg'), FAKE_JPEG);
		// The start: a photo store read from the folder, and the app on it.
		const started = await harness({ cards: h.cards, images: new ImageStore(h.images.dir) });
		try {
			const { cards } = (await (await started.app.request('/api/library')).json()) as LibraryResponse;
			assert.deepEqual(Object.fromEntries(cards.map((c) => [c.card_id, c.has_photo])), {
				titan: false,
				wings: true,
			});
		} finally {
			await started.cleanup();
		}
	} finally {
		await h.cleanup();
	}
});

test('POST /api/cards while another connection holds the write lock answers 500 and stores nothing: the photo it wrote is removed, and a photo a card already had is kept', async (t) => {
	t.mock.method(console, 'error', () => {});
	const { dir, cleanup } = await tempDir();
	const file = path.join(dir, 'cards.db');
	const cards = CardStore.open(file);
	const catalog = new CardCatalog([
		meta(),
		meta({ scryfall_id: 'sf-chain', name: 'Chain Lightning', set_code: 'leg', collector_number: '1' }),
	]);
	const h = await harness({ cards, catalog });
	const lock = new DatabaseSync(file);
	try {
		// An imported foil card (no photo), and a scanned non-foil one (with a photo).
		cards.insert({
			card_id: 'imported',
			scryfall_id: 'sf-bolt',
			name: 'Lightning Bolt',
			set_code: 'm11',
			collector_number: '146',
			foil: true,
		});
		assert.equal((await h.add('shown')).status, 201);
		const before = cards.list();
		lock.exec('BEGIN IMMEDIATE');
		// A new printing, a fold into the imported card, a fold into the card with a photo.
		for (const [id, scryfallId, foil] of [
			['new1', 'sf-chain', false],
			['s2', 'sf-bolt', true],
			['s3', 'sf-bolt', false],
		] as const) {
			assert.equal((await h.add(id, foil, scryfallId)).status, 500, id);
		}
		lock.exec('ROLLBACK');
		assert.deepEqual(cards.list(), before, 'no row added or changed');
		assert.deepEqual(await readdir(h.images.dir), ['shown.jpg']);
		assert.deepEqual(new Uint8Array(await readFile(h.images.pathFor('shown'))), FAKE_JPEG);
	} finally {
		lock.close();
		cards.close();
		await h.cleanup();
		await cleanup();
	}
});

test('has_photo follows the scan photo', async () => {
	const h = await harness();
	try {
		const added = (await (await h.add('c1')).json()) as AddCardResponse;
		assert.equal(added.card.has_photo, true);
		const got = (await (await h.app.request('/api/cards/c1')).json()) as CardResponse;
		assert.equal(got.card.has_photo, true);
		// The card as the library lists it: its stored fields and its printing's attributes.
		assert.equal(got.card.artist, 'Christopher Rush');
		const listed = (await (await h.app.request('/api/library')).json()) as LibraryResponse;
		assert.deepEqual(got.card, listed.cards[0]);
		assert.equal(h.images.has('c1'), true);
		await h.images.remove('c1');
		assert.equal(h.images.has('c1'), false);
		const later = (await (await h.app.request('/api/cards/c1')).json()) as CardResponse;
		assert.equal(later.card.has_photo, false);
	} finally {
		await h.cleanup();
	}
});

test('static routes: the single-page shell, hashed assets kept for good, and a 404 for a missing file', async () => {
	const h = await harness();
	try {
		const shell = await h.app.request('/');
		assert.equal(shell.status, 200);
		assert.match(await shell.text(), /shell/);
		assert.equal(shell.headers.get('cache-control'), 'no-cache');
		const deep = await h.app.request('/some/client/route');
		assert.equal(deep.status, 200);
		// Every other GET renders the shell: a dot that does not end the path in an extension does not
		// make it a file.
		for (const url of ['/card.', '/v1.2/route']) {
			const page = await h.app.request(url);
			assert.equal(page.status, 200, url);
			assert.match(await page.text(), /shell/, url);
			assert.equal(page.headers.get('cache-control'), 'no-cache', url);
		}
		assert.equal((await h.app.request('/assets/app-stale00.js')).status, 404);
		assert.equal((await h.app.request('/favicon.ico')).status, 404);

		const asset = await h.app.request('/assets/app-abc123.js');
		assert.equal(asset.status, 200);
		assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
		assert.equal((await h.app.request('/scans/nope.jpg')).status, 404);
	} finally {
		await h.cleanup();
	}
});

test('a request under /api that no route takes, even one carrying what the right method would accept, gets a JSON error and changes nothing', async () => {
	const h = await harness();
	try {
		await h.add('c1');
		const before = { card: h.cards.get('c1'), photos: await readdir(h.images.dir) };

		// An address no route has: the catch-all's 404, whatever the method.
		for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
			const missing = await h.app.request('/api/nope', { method });
			assert.equal(missing.status, 404, method);
			assert.deepEqual(await missing.json(), { error: 'No such endpoint', status: 404 }, method);
		}

		// A known address with a method it does not take, sent with the body and query its own method
		// accepts, so the method alone is wrong; the prefix alone; an address deeper or shallower than a
		// card's; a trailing slash. (/api/cards/.. and /api/cards/%2e%2e reach the app as /api/, after the
		// URL is read.) The status is not stated; the error shape is.
		const jpeg = { body: FAKE_JPEG, headers: { 'content-type': 'image/jpeg' } };
		const csv = {
			body: 'Count,Name,Edition,Collector Number\n2,Lightning Bolt,m11,146\n',
			headers: { 'content-type': 'text/csv' },
		};
		const rename = {
			body: JSON.stringify({ name: 'Renamed' }),
			headers: { 'content-type': 'application/json' },
		};
		const scan = '/api/cards?card_id=w1&scryfall_id=sf-bolt&foil=1';
		const notServed: [method: string, url: string, init?: RequestInit][] = [
			['POST', '/api/library'],
			['PUT', '/api/library'],
			['DELETE', '/api/library'],
			['GET', '/api/library/'],
			['GET', '/api/identify'],
			['PUT', '/api/identify', jpeg],
			['DELETE', '/api/identify', jpeg],
			['PATCH', '/api/identify', jpeg],
			['GET', scan],
			['PUT', scan, jpeg],
			['DELETE', scan, jpeg],
			['PATCH', scan, jpeg],
			['POST', '/api/cards/c1', rename],
			['PATCH', '/api/cards/c1', rename],
			['POST', '/api/health'],
			['DELETE', '/api/health'],
			['GET', '/api/import'],
			['PUT', '/api/import', csv],
			['POST', '/api/export?format=full'],
			['POST', '/api/search?q=bolt'],
			['GET', '/api'],
			['GET', '/api/'],
			['GET', '/api/cards/..'],
			['GET', '/api/cards/%2e%2e'],
			['GET', '/api/cards/a/b'],
			['GET', '/api/cards/'],
		];
		for (const [method, url, init] of notServed) {
			const what = `${method} ${url}`;
			const res = await h.app.request(url, { method, ...init });
			assert.ok(!res.ok, `${what}: ${res.status}`);
			const body = (await res.json()) as Record<string, unknown>;
			assert.deepEqual(Object.keys(body).sort(), ['error', 'status'], what);
			assert.ok(typeof body.error === 'string' && body.status === res.status, what);
		}
		// No card added, imported, renamed or deleted; no photo written.
		assert.equal(h.cards.count(), 1);
		assert.deepEqual({ card: h.cards.get('c1'), photos: await readdir(h.images.dir) }, before);
	} finally {
		await h.cleanup();
	}
});

test('an unexpected failure answers 500 without its message and is reported once', async (t) => {
	const errors = t.mock.method(console, 'error', () => {});
	const h = await harness({
		identifier: {
			indexed: 1,
			identify: async () => {
				throw new Error('secret detail');
			},
		},
	});
	try {
		const res = await h.identify();
		assert.equal(res.status, 500);
		assert.deepEqual(await res.json(), { error: 'Internal server error', status: 500 });
		assert.equal(errors.mock.callCount(), 1);
		const [line, cause] = errors.mock.calls[0]?.arguments ?? [];
		assert.equal(line, 'POST /api/identify failed:');
		assert.ok(
			cause instanceof Error && cause.message === 'secret detail',
			'the cause goes to the server log',
		);
	} finally {
		await h.cleanup();
	}
});
