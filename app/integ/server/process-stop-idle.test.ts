import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startServer } from '../harness/server.ts';

// Phase 5, Checklist, Server: "Fail-fast startup; graceful shutdown". The server shuts down on the signal
// by its own handling of it: it ends by itself, not killed by the signal. No exit code and no time are
// stated.

test('2a.process.stop.sigterm-idle: on SIGTERM with nothing in flight the server shuts itself down: it ends by itself, not killed by the signal', async (t) => {
	const server = await startServer(t);

	const exit = await server.stop('SIGTERM');

	assert.equal(exit.signal, null, `it ends by itself, not by the SIGTERM (exit code ${exit.code})`);
});

test('2a.process.stop.sigint-idle: on SIGINT (Ctrl-C) with nothing in flight the server shuts itself down: it ends by itself, not killed by the signal', async (t) => {
	const server = await startServer(t);

	const exit = await server.stop('SIGINT');

	assert.equal(exit.signal, null, `it ends by itself, not by the SIGINT (exit code ${exit.code})`);
});
