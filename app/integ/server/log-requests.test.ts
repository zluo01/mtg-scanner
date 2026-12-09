import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request, startServer } from '../harness/server.ts';

// README.md, Configuration: the server "logs one line per API request".

test('2a.log.api-request: each request under /api/ that the app answers, whatever its method and status, is one line of the log', async (t) => {
	const server = await startServer(t);
	// Every path once, so each line can only be its request's.
	const sent: [method: string, path: string, init?: RequestInit][] = [
		['GET', '/api/health'], // 200
		['HEAD', '/api/export'], // 200
		[
			'POST',
			'/api/import',
			{
				headers: { 'content-type': 'text/csv' },
				body: 'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n',
			},
		], // 200
		['GET', '/api/library'], // 200
		['POST', '/api/identify', { headers: { 'content-type': 'text/plain' }, body: 'not a photo' }], // 400
		['DELETE', '/api/cards/no-such-card'], // 404
		['GET', '/api/nope'], // 404, no such endpoint
	];
	for (const [method, path, init] of sent) await request(server, path, { method, ...init });

	// The lines come in the order of the requests: once the last one's is in, so are the others'.
	await server.waitForOutput(/(^|\s)\/api\/nope(\s|$)/);
	const log = server.output().split('\n');
	for (const [method, path] of sent) {
		const lines = log.filter((line) => {
			const words = line.split(/\s+/);
			return words.includes(method) && words.includes(path);
		});
		assert.equal(lines.length, 1, `${method} ${path}: ${JSON.stringify(lines)}`);
	}
});
