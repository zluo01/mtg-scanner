import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { raw, startServer } from '../harness/server.ts';

// README.md, API: "/models/*" serves the browser-side ONNX models; Phase 5, REST API: "ONNX files, 1-day
// cache".

test('2a.models.detector: the detector is served from DATA_DIR/models as it is on disk, cached for a day', async (t) => {
	const server = await startServer(t);
	const onDisk = fs.readFileSync(path.join(server.dataDir, 'models', 'card-detector.onnx'));

	const reply = await raw(server, 'GET /models/card-detector.onnx HTTP/1.1');

	assert.equal(reply.status, 200);
	assert.ok(reply.body.equals(onDisk), 'the ONNX file, as on disk');
	const directives = (reply.headers['cache-control'] ?? '').split(',').map((d) => d.trim());
	assert.ok(directives.includes('max-age=86400'), `one day: Cache-Control ${reply.headers['cache-control']}`);
});
