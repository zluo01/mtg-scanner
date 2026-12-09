import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request, type Server, startServer } from '../harness/server.ts';

// README.md, Configuration: HOST is the bind address, 0.0.0.0 by default; "use 127.0.0.1 to keep it
// local". Run natively: the phone opens the app at the machine's LAN address.

/** What GET /api/health at `url` gets: its status, or the reason nothing answered there. */
async function healthAt(url: string): Promise<number | string> {
	try {
		return (await request({ url } as Server, '/api/health')).status;
	} catch (err) {
		return (err as { cause?: { code?: string } }).cause?.code ?? (err as Error).message;
	}
}

test('2a.process.env.host-unset: without HOST the server binds every interface: it answers at 127.0.0.1 and at the machine’s LAN address', async (t) => {
	const server = await startServer(t, { env: { HOST: undefined } });

	assert.deepEqual([await healthAt(server.url), await healthAt(server.lanUrl)], [200, 200]);
});

test('2a.process.env.host-loopback: with HOST=127.0.0.1 only the machine itself reaches the server: 127.0.0.1 answers, the LAN address is refused', async (t) => {
	const server = await startServer(t, { env: { HOST: '127.0.0.1' } });

	assert.deepEqual([await healthAt(server.url), await healthAt(server.lanUrl)], [200, 'ECONNREFUSED']);
});
