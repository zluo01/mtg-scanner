/** Static serving: cache headers, the single-page fallback, missing files, traversal, API-only mode. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HealthResponse } from '../../shared/api.ts';
import { harness, SHELL } from './http-harness.ts';

test('cache headers: a file outside /assets/ and a client route revalidate', async () => {
	const h = await harness();
	try {
		// Only names under /assets/ are hashed by the build, so only those are kept for good.
		// A file anywhere else revalidates, whatever its extension.
		const sw = await h.app.request('/sw.js');
		assert.equal(sw.status, 200);
		assert.equal(await sw.text(), 'sw-bytes');
		assert.equal(sw.headers.get('cache-control'), 'no-cache');

		// The shell, asked for by name or reached through a client-side route, revalidates like `/`. So
		// does a folder of the build that has no index of its own, and `/assets` without its slash, which
		// is not under /assets/ and so not a file to keep for good.
		for (const url of ['/index.html', '/index.html?v=2', '/some/client/route', '/icons/', '/assets']) {
			const page = await h.app.request(url);
			assert.equal(page.status, 200, url);
			assert.equal(await page.text(), SHELL, url);
			assert.equal(page.headers.get('cache-control'), 'no-cache', url);
		}
	} finally {
		await h.cleanup();
	}
});

test('the shell answers GET only; a missing scan is a JSON 404, not the shell, and the detector model is not served', async () => {
	const h = await harness();
	try {
		assert.equal((await h.app.request('/some/client/route', { method: 'POST' })).status, 404);

		const missing: [url: string, error: string][] = [
			['/scans/nope', 'No such scan'],
			['/scans/nope.jpg', 'No such scan'],
			// The server finds the cards itself: the model stays in the data directory.
			['/models/card-detector.onnx', 'Not found'],
		];
		for (const [url, error] of missing) {
			const res = await h.app.request(url);
			assert.equal(res.status, 404, url);
			assert.deepEqual(await res.json(), { error, status: 404 }, url);
		}
	} finally {
		await h.cleanup();
	}
});

test('traversal: an encoded path out of /scans or the web root is a JSON 404, never the database or a model', async () => {
	const h = await harness();
	try {
		// Traversal: `cards.db` and the models sit beside the served directories and must never
		// come back. The error names the handler that refused the path.
		const traversal: [url: string, error: string][] = [
			['/models/..%2fcards.db', 'Not found'],
			['/assets/..%2F..%2fcards.db', 'Not found'],
			['/%2e%2e%2fmodels%2fcard-detector.onnx', 'Not found'],
			['/..%5ccards.db', 'Not found'],
			['/scans/..%2fcards.db', 'No such scan'],
			['/scans/..%2fmodels%2fcard-detector.onnx', 'No such scan'],
			['/scans/%252e%252e/cards.db', 'No such scan'],
			['/..%2fcards.db', 'Not found'],
		];
		for (const [url, error] of traversal) {
			const res = await h.app.request(url);
			const body = await res.text();
			assert.ok(!body.includes('secret-db-bytes'), `${url} leaked the database`);
			assert.ok(!body.includes('onnx-bytes'), `${url} leaked the model`);
			assert.equal(res.status, 404, url);
			assert.deepEqual(JSON.parse(body), { error, status: 404 }, url);
		}
	} finally {
		await h.cleanup();
	}
});

test('API-only mode (no web dist) serves the API, and no pages and no model', async () => {
	const h = await harness({ webDist: null });
	try {
		assert.equal((await h.app.request('/')).status, 404);
		assert.equal((await h.app.request('/some/client/route')).status, 404);

		const health = await h.app.request('/api/health');
		assert.equal(health.status, 200);
		assert.deepEqual((await health.json()) as HealthResponse, {
			ok: true,
			cards_indexed: 1,
			library_size: 0,
		});

		const model = await h.app.request('/models/card-detector.onnx');
		assert.equal(model.status, 404);
		assert.ok(!(await model.text()).includes('onnx-bytes'));
	} finally {
		await h.cleanup();
	}
});
