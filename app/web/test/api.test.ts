import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, api, errorMessage, isNotFound } from '../src/lib/api.ts';
import { withGlobal } from './helpers.ts';

/** What a request asks: where, how, with which type and body (each only when it has one). */
interface Call {
	path: string;
	method: string;
	type?: string;
	body?: BodyInit;
	signal?: AbortSignal;
}

/** Run `fn` with `fetch` replaced by a recorder that answers every request with `respond()`. */
function withFetch<T>(respond: () => Response, fn: (calls: Call[]) => Promise<T>): Promise<T> {
	const calls: Call[] = [];
	const recorder = async (path: string, init: RequestInit = {}) => {
		const call: Call = { path, method: init.method ?? 'GET' };
		const type = new Headers(init.headers).get('content-type');
		if (type !== null) call.type = type;
		if (init.body != null) call.body = init.body;
		if (init.signal) call.signal = init.signal;
		calls.push(call);
		return respond();
	};
	return withGlobal('fetch', recorder, () => fn(calls));
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('library asks for /api/library and resolves to the parsed body', async () => {
	const body = { cards: [{ card_id: 'c1', name: 'Lightning Bolt' }] };
	await withFetch(
		() => json(body),
		async (calls) => {
			assert.deepEqual(await api.library(), body);
			assert.deepEqual(calls, [{ path: '/api/library', method: 'GET' }]);
		},
	);
});

test('identify and addScan post the photo with its own type, or as image/jpeg when it has none', async () => {
	const typeless = new Blob(['x']);
	const png = new Blob(['x'], { type: 'image/png' });
	await withFetch(
		() => json({}),
		async (calls) => {
			await api.identify(typeless);
			await api.identify(png);
			await api.addScan('id 1', typeless, { scryfall_id: 'sf-bolt', foil: true });
			await api.addScan('abc', png, { scryfall_id: 'sf&1', foil: false });
			assert.deepEqual(calls, [
				{ path: '/api/identify', method: 'POST', type: 'image/jpeg', body: typeless },
				{ path: '/api/identify', method: 'POST', type: 'image/png', body: png },
				// The id is escaped (a space as + in a query), and foil is 1 or 0.
				{
					path: '/api/cards?card_id=id+1&scryfall_id=sf-bolt&foil=1',
					method: 'POST',
					type: 'image/jpeg',
					body: typeless,
				},
				{
					path: '/api/cards?card_id=abc&scryfall_id=sf%261&foil=0',
					method: 'POST',
					type: 'image/png',
					body: png,
				},
			]);
			assert.equal(calls[2]?.body, typeless, 'the photo itself is the body');
			assert.equal(calls[3]?.body, png, 'the photo itself is the body');
		},
	);
});

// Phase 5, REST API: POST /api/find answers the cut-out's JPEG for one card, `{ found }` for none or several.
test('find posts the shrunk photo and resolves to the cut-out the server answers, or to how many cards it found', async () => {
	const shrunk = new Blob(['photo'], { type: 'image/jpeg' });
	const cutOut = new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
		headers: { 'content-type': 'image/jpeg' },
	});
	await withFetch(
		() => cutOut,
		async (calls) => {
			const { found, jpeg } = await api.find(shrunk);
			assert.equal(found, 1);
			assert.deepEqual(
				[...new Uint8Array(await jpeg!.arrayBuffer())],
				[0xff, 0xd8, 0xff],
				'the bytes answered',
			);
			assert.deepEqual(calls, [{ path: '/api/find', method: 'POST', type: 'image/jpeg', body: shrunk }]);
		},
	);
	for (const count of [0, 3]) {
		await withFetch(
			() => json({ found: count }),
			async () => assert.deepEqual(await api.find(new Blob(['photo'])), { found: count, jpeg: null }),
		);
	}
	// A success that is neither, such as a network's sign-in page: an error in plain words.
	await withFetch(
		() => new Response('<html>Sign in to this network</html>', { status: 200 }),
		() =>
			assert.rejects(api.find(shrunk), (err) => {
				assert.ok(err instanceof ApiError);
				assert.deepEqual([err.status, err.message], [200, 'Unexpected reply from the server']);
				return true;
			}),
	);
});

test('update, remove, search and importCsv build their path, method, headers and body', async () => {
	const signal = new AbortController().signal;
	const csv = new Blob(['Count,Name\n1,Forest\n']);
	await withFetch(
		() => json({}),
		async (calls) => {
			await api.update('a b', { count_change: 1 });
			await api.remove('a/b');
			await api.search('neo 172 & more', signal);
			await api.importCsv(csv, 'add');
			assert.deepEqual(calls, [
				{ path: '/api/cards/a%20b', method: 'PUT', type: 'application/json', body: '{"count_change":1}' },
				{ path: '/api/cards/a%2Fb', method: 'DELETE' },
				{ path: '/api/search?q=neo+172+%26+more', method: 'GET', signal },
				{ path: '/api/import?mode=add', method: 'POST', type: 'text/csv', body: csv },
			]);
			assert.equal(calls[2]?.signal, signal, 'the signal handed on is the one the caller gave');
			assert.equal(calls[3]?.body, csv, 'the file itself is the body');
		},
	);
});

test('exportUrl names the format only when it is not the full export', () => {
	assert.equal(api.exportUrl(), '/api/export');
	assert.equal(api.exportUrl('full'), '/api/export');
	assert.equal(api.exportUrl('moxfield'), '/api/export?format=moxfield');
});

test('a failed request rejects with an ApiError carrying the status and what the server said', async () => {
	const fails = (respond: () => Response, expected: { name: string; status: number; message: string }) =>
		withFetch(respond, () =>
			assert.rejects(api.library(), (err) => {
				assert.ok(err instanceof ApiError, 'the rejection is an ApiError');
				assert.deepEqual({ name: err.name, status: err.status, message: err.message }, expected);
				assert.equal(errorMessage(err), expected.message, 'what the app shows the user');
				return true;
			}),
		);
	await fails(
		() => {
			throw new TypeError('fetch failed');
		},
		{ name: 'ApiError', status: 0, message: 'Network error. Is the server running?' },
	);
	await fails(() => json({ error: 'Invalid card_id' }, 400), {
		name: 'ApiError',
		status: 400,
		message: 'Invalid card_id',
	});
	// No usable message in the body: the status is all there is to say.
	for (const [status, body] of [
		[502, '<html>Bad gateway</html>'],
		[500, '{"error":42}'],
		[404, 'null'],
	] as const) {
		await fails(() => new Response(body, { status }), {
			name: 'ApiError',
			status,
			message: `Request failed (${status})`,
		});
	}
	// A success that is not JSON, such as a network's sign-in page: an error in plain words, not the parser's.
	await fails(() => new Response('<html>Sign in to this network</html>', { status: 200 }), {
		name: 'ApiError',
		status: 200,
		message: 'Unexpected reply from the server',
	});
});

test('a "not found" from the server is told by its status alone, whatever the words (Phase 6, decision 29)', async () => {
	const answers: [string, () => Response, boolean][] = [
		["404 with the server's error", () => json({ error: 'Card not found', status: 404 }, 404), true],
		['404 with no error of the server', () => new Response('<html>Not here</html>', { status: 404 }), true],
		['500 whose words say not found', () => json({ error: 'Card not found', status: 500 }, 500), false],
		['400 whose words say not found', () => json({ error: 'Card c1 not found', status: 400 }, 400), false],
		[
			'nothing answered',
			() => {
				throw new TypeError('fetch failed');
			},
			false,
		],
	];
	for (const [what, respond, notFound] of answers) {
		const err = await withFetch(respond, () => api.remove('c1').catch((e: unknown) => e));
		assert.equal(isNotFound(err), notFound, what);
	}
	assert.equal(
		isNotFound(new Error('Card not found')),
		false,
		'a failure that is not an answer of the server',
	);
});

test('errorMessage is the message of an Error and a fixed text for anything else', () => {
	assert.equal(errorMessage(new Error('boom')), 'boom');
	for (const notAnError of ['str', undefined, { message: 'obj' }]) {
		assert.equal(errorMessage(notAnError), 'Something went wrong');
	}
});
