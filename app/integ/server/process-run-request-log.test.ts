import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { photo, printing, request, startServer } from '../harness/server.ts';

// README.md, Configuration: the server "logs one line per API request".

test('2a.process.run.request-log: every API request the app sends, by each of its methods (GET, POST, PUT, DELETE), answered or refused, is one line of the log', async (t) => {
	const server = await startServer(t);
	const titan = await printing('m11', '146');
	const json = (body: unknown): RequestInit => ({
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	// The app's own requests (web/src/lib/api.ts), each method and path once, so each line can only be
	// its request's: the scan's Add, the card detail's plus (and one refused), a search, an identify the
	// server cannot read, the card detail's Delete.
	const sent: [method: string, path: string, init?: RequestInit][] = [
		[
			'POST',
			`/api/cards?card_id=log-titan&scryfall_id=${titan.scryfall_id}&foil=0`,
			{ headers: { 'content-type': 'image/jpeg' }, body: fs.readFileSync(photo('single-m11-146.jpg')) },
		],
		['PUT', '/api/cards/log-titan', json({ count_change: 1 })],
		['PUT', '/api/cards/no-such-card', json({ count_change: 1 })],
		['GET', '/api/search?q=inferno%20titan'],
		['POST', '/api/identify', { headers: { 'content-type': 'image/jpeg' }, body: 'not an image' }],
		['DELETE', '/api/cards/log-titan'],
	];
	for (const [method, target, init] of sent) await request(server, target, { method, ...init });

	// The lines come in the order of the requests: once the last one's is in, so are the others'.
	await server.waitForOutput(/(^|\s)DELETE \/api\/cards\/log-titan(\s|$)/);
	const log = server.output().split('\n');
	for (const [method, target] of sent) {
		const pathname = target.split('?')[0]!;
		const lines = log.filter((line) => {
			const words = line.split(/\s+/);
			return words.includes(method) && words.includes(pathname);
		});
		assert.equal(lines.length, 1, `${method} ${pathname}: ${JSON.stringify(lines)}`);
	}
});
