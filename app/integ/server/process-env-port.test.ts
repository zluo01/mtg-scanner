import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { request, type Server, startServer } from '../harness/server.ts';

// README.md, Configuration: PORT is the listening port.

test('2a.process.env.port-set: with PORT set, the server listens on that port', async (t) => {
	const server = await startServer(t); // the harness sets PORT to a port of its own range
	// The PORT the process was given, read from its environment, not from what it logs.
	const environ = fs.readFileSync(`/proc/${server.pid}/environ`, 'utf8').split('\0');
	const port = Number(environ.find((v) => v.startsWith('PORT='))?.slice('PORT='.length));
	assert.ok(port > 0, `PORT=${port}`);

	const reply = await request({ url: `http://127.0.0.1:${port}` } as Server, '/api/health');

	assert.deepEqual([reply.status, reply.body.ok], [200, true], `the server answers on ${port}`);
});
