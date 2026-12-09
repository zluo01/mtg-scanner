import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD } from '../harness/config.ts';
import { raw, type Server, startServer } from '../harness/server.ts';

// The files of the build outside /assets/ have no hash in their names, so they revalidate: Phase 5,
// REST API ("every other file and the shell no-cache"); app.ts ("everything else (index.html, sw.js,
// manifest) revalidates").

/** A file of the build, as the browser asks for it: 200, the file's bytes, Cache-Control no-cache. */
async function assertRevalidated(server: Server, target: string) {
	const reply = await raw(server, `GET ${target} HTTP/1.1`);
	assert.equal(reply.status, 200, target);
	assert.ok(reply.body.equals(fs.readFileSync(path.join(BUILD, target))), `${target}: the build's file`);
	const directives = (reply.headers['cache-control'] ?? '').split(',').map((d) => d.trim());
	assert.ok(directives.includes('no-cache'), `${target}: Cache-Control ${reply.headers['cache-control']}`);
	return reply;
}

test('2a.static.sw-js: the service worker script is served and revalidates (no-cache)', async (t) => {
	await assertRevalidated(await startServer(t), '/sw.js');
});

test('2a.static.manifest: the web manifest is served and revalidates (no-cache)', async (t) => {
	await assertRevalidated(await startServer(t), '/manifest.webmanifest');
});

test('2a.static.icons: each of the three icons is served as image/png and revalidates (no-cache)', async (t) => {
	const server = await startServer(t);
	for (const icon of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
		const reply = await assertRevalidated(server, `/icons/${icon}`);
		assert.equal(reply.headers['content-type'], 'image/png', icon);
	}
});
