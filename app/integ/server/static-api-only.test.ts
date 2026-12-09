import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD } from '../harness/config.ts';
import { addCard, photo, printing, raw, request, startServer } from '../harness/server.ts';

// WEB_DIST set to empty is API-only mode (README.md, Configuration; Phase 5, Server environment: "empty
// string = API only"): no pages, while the API, the scan photos and the models are served as always
// (README.md, API: `/scans/:id.jpg` and `/models/*` beside `/api/*`).

test('2a.static.api-only.pages: with WEB_DIST empty, the shell, a client route, a hashed asset and the service worker are each a 404', async (t) => {
	const server = await startServer(t, { env: { WEB_DIST: '' } });
	const script = fs.readdirSync(path.join(BUILD, 'assets')).find((f) => /^index-.+\.js$/.test(f));
	assert.ok(script, 'the build has its hashed script');

	for (const target of ['/', '/index.html', '/some/client/route', `/assets/${script}`, '/sw.js']) {
		const reply = await raw(server, `GET ${target} HTTP/1.1`);
		assert.equal(reply.status, 404, `${target}: no page`);
	}
});

test('2a.static.api-only.api-and-models: with WEB_DIST empty, the API, the scan photos and the models are still served', async (t) => {
	const server = await startServer(t, { env: { WEB_DIST: '' } });
	const detector = fs.statSync(path.join(server.dataDir, 'models', 'card-detector.onnx'));

	const health = await request(server, '/api/health');
	assert.equal(health.status, 200);
	assert.equal(health.body.ok, true);

	const { card } = await addCard(server, (await printing('zen', '21')).scryfall_id, {
		photo: 'single-zen-21.jpg',
	});
	const scan = await raw(server, `GET /scans/${card.card_id}.jpg HTTP/1.1`);
	assert.equal(scan.status, 200, 'the scan photo');
	assert.ok(scan.body.equals(fs.readFileSync(photo('single-zen-21.jpg'))), 'the scan photo, as uploaded');

	const model = await request(server, '/models/card-detector.onnx', { method: 'HEAD' });
	assert.equal(model.status, 200, 'the detector');
	assert.equal(Number(model.headers.get('content-length')), detector.size, 'the detector, whole');

	// What the app's own routes answer when there is nothing there: its JSON error, not the 404 of a page.
	// A model that is not there is a 404 (app.ts: a path that looks like a file is a 404, not the shell); for
	// an address under /api/ only the shape is stated (shared/api.ts, ErrorResponse).
	const model404 = await request(server, '/models/nope.onnx');
	assert.equal(model404.status, 404, '/models/nope.onnx');
	assert.deepEqual(Object.keys(model404.body).sort(), ['error', 'status'], '/models/nope.onnx');
	assert.deepEqual([typeof model404.body.error, model404.body.status], ['string', 404], '/models/nope.onnx');
	const api = await request(server, '/api/nope');
	assert.ok(api.status < 200 || api.status >= 300, `/api/nope: not a 2xx (${api.status})`);
	assert.deepEqual(Object.keys(api.body).sort(), ['error', 'status'], '/api/nope');
	assert.deepEqual([typeof api.body.error, api.body.status], ['string', api.status], '/api/nope');
});
