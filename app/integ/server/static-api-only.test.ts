import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD } from '../harness/config.ts';
import { addCard, photo, printing, raw, request, startServer } from '../harness/server.ts';

// WEB_DIST set to empty is API-only mode (README.md, Configuration; Phase 5, Server environment: "empty
// string = API only"): no pages, while the API and the scan photos are served as always (README.md, API:
// `/scans/:id.jpg` beside `/api/*`). The models are the server's own: it serves none of them.

test('2a.static.api-only.pages: with WEB_DIST empty, the shell, a client route, a hashed asset and the service worker are each a 404', async (t) => {
	const server = await startServer(t, { env: { WEB_DIST: '' } });
	const script = fs.readdirSync(path.join(BUILD, 'assets')).find((f) => /^index-.+\.js$/.test(f));
	assert.ok(script, 'the build has its hashed script');

	for (const target of ['/', '/index.html', '/some/client/route', `/assets/${script}`, '/sw.js']) {
		const reply = await raw(server, `GET ${target} HTTP/1.1`);
		assert.equal(reply.status, 404, `${target}: no page`);
	}
});

test('2a.static.api-only.api: with WEB_DIST empty, the API and the scan photos are still served, and no model', async (t) => {
	const server = await startServer(t, { env: { WEB_DIST: '' } });
	const detector = fs.readFileSync(path.join(server.dataDir, 'models', 'card-detector.onnx')).subarray(0, 64);

	const health = await request(server, '/api/health');
	assert.equal(health.status, 200);
	assert.equal(health.body.ok, true);

	const { card } = await addCard(server, (await printing('zen', '21')).scryfall_id, {
		photo: 'single-zen-21.jpg',
	});
	const scan = await raw(server, `GET /scans/${card.card_id}.jpg HTTP/1.1`);
	assert.equal(scan.status, 200, 'the scan photo');
	assert.ok(scan.body.equals(fs.readFileSync(photo('single-zen-21.jpg'))), 'the scan photo, as uploaded');

	// The detector, at the address the browser once fetched it from: not served.
	const model = await raw(server, 'GET /models/card-detector.onnx HTTP/1.1');
	assert.equal(model.status, 404, 'the detector');
	assert.ok(!model.bytes.includes(detector), 'none of the detector');

	// What the app's own routes answer when there is nothing there: its JSON error, not the 404 of a page;
	// for an address under /api/ only the shape is stated (shared/api.ts, ErrorResponse).
	const api = await request(server, '/api/nope');
	assert.ok(api.status < 200 || api.status >= 300, `/api/nope: not a 2xx (${api.status})`);
	assert.deepEqual(Object.keys(api.body).sort(), ['error', 'status'], '/api/nope');
	assert.deepEqual([typeof api.body.error, api.body.status], ['string', api.status], '/api/nope');
});
