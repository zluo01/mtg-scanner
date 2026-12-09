/** The request log: one line per API request and per failed request, plus the import summary. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { harness } from './http-harness.ts';

type RequestLine = [method: string, path: string, status: number];

/** A request line is `METHOD path status N.Nms`; the duration is the only part that varies. */
function assertRequestLine(actual: unknown, [method, path, status]: RequestLine): void {
	const prefix = `${method} ${path} ${status} `;
	assert.ok(typeof actual === 'string' && actual.startsWith(prefix), `${actual} is not "${prefix}N.Nms"`);
	assert.match(actual.slice(prefix.length), /^\d+\.\dms$/, actual);
}

/** Exactly these lines, in this order: a string is matched whole, a tuple as a request line. */
function assertLines(actual: string[], expected: (string | RequestLine)[]): void {
	assert.equal(actual.length, expected.length, `logged: ${JSON.stringify(actual)}`);
	for (const [i, want] of expected.entries()) {
		if (typeof want === 'string') assert.equal(actual[i], want);
		else assertRequestLine(actual[i], want);
	}
}

test('logs API requests and failures, one line each; successful static requests are silent', async () => {
	const lines: string[] = [];
	const logged = () => lines.splice(0);
	const h = await harness({ log: (l) => lines.push(l) });
	try {
		assert.equal((await h.app.request('/api/health')).status, 200);
		assertLines(logged(), [['GET', '/api/health', 200]]);

		// The query string is not part of the logged path.
		assert.equal((await h.add('c1')).status, 201);
		assert.equal((await h.app.request('/api/search?q=bolt')).status, 200);
		assert.equal((await h.app.request('/api/nope')).status, 404);
		assertLines(logged(), [
			['POST', '/api/cards', 201],
			['GET', '/api/search', 200],
			['GET', '/api/nope', 404],
		]);

		// The page, a hashed asset, a model and a scan photo are served without a line.
		for (const url of [
			'/',
			'/some/client/route',
			'/assets/app-abc123.js',
			'/models/card-detector.onnx',
			'/scans/c1.jpg',
		]) {
			assert.equal((await h.app.request(url)).status, 200, url);
		}
		assertLines(logged(), []);

		// A static request that fails is logged.
		assert.equal((await h.app.request('/favicon.ico')).status, 404);
		assert.equal((await h.app.request('/scans/nope.jpg')).status, 404);
		assertLines(logged(), [
			['GET', '/favicon.ico', 404],
			['GET', '/scans/nope.jpg', 404],
		]);
	} finally {
		await h.cleanup();
	}
});

test('an import logs what it did, then its request line', async () => {
	const lines: string[] = [];
	const logged = () => lines.splice(0);
	const h = await harness({ log: (l) => lines.push(l) });
	try {
		const post = (body: string) =>
			h.app.request('/api/import', { method: 'POST', body, headers: { 'content-type': 'text/csv' } });
		const csv = 'Count,Name,Edition,Collector Number\n2,Lightning Bolt,m11,146\n1,Nope,zzz,1\n';

		assert.equal((await post(csv)).status, 200);
		assertLines(logged(), ['import: 2 rows, 1 added, 0 updated, 1 unmatched', ['POST', '/api/import', 200]]);

		// A file that is refused did nothing, so there is no summary.
		assert.equal((await post('   ')).status, 400);
		assertLines(logged(), [['POST', '/api/import', 400]]);
	} finally {
		await h.cleanup();
	}
});

test('without a logger the app writes its lines to console.log; null silences it', async (t) => {
	const printed = t.mock.method(console, 'log', () => {});
	const loud = await harness({ log: undefined });
	const silent = await harness({ log: null });
	try {
		assert.equal((await silent.app.request('/api/health')).status, 200);
		assert.equal(printed.mock.callCount(), 0);

		assert.equal((await loud.app.request('/api/health')).status, 200);
		assert.equal(printed.mock.callCount(), 1);
		assertRequestLine(printed.mock.calls[0]?.arguments[0], ['GET', '/api/health', 200]);
	} finally {
		await loud.cleanup();
		await silent.cleanup();
	}
});
