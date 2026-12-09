import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD } from '../harness/config.ts';
import { printing, raw, type Server, startServer } from '../harness/server.ts';

// The single-page app: `/` and every other GET that is not a file render the shell, index.html, and
// the shell always revalidates (app.ts, "Single-page app: every other GET renders the shell" and
// "everything else (index.html, sw.js, manifest) revalidates"; Phase 5, REST API: "every other file and
// the shell no-cache").

/** A page as the browser asks for it: the shell of the build, 200, with Cache-Control no-cache. */
async function assertShell(server: Server, target: string): Promise<void> {
	const reply = await raw(server, `GET ${target} HTTP/1.1`);
	assert.equal(reply.status, 200, target);
	assert.ok(reply.body.equals(fs.readFileSync(path.join(BUILD, 'index.html'))), `${target}: the shell`);
	const directives = (reply.headers['cache-control'] ?? '').split(',').map((d) => d.trim());
	assert.ok(directives.includes('no-cache'), `${target}: Cache-Control ${reply.headers['cache-control']}`);
}

test('2a.static.root: / is the shell (the build’s index.html), Cache-Control no-cache', async (t) => {
	await assertShell(await startServer(t), '/');
});

test('2a.static.client-route: a path that is not a file is the shell, no-cache', async (t) => {
	await assertShell(await startServer(t), '/some/client/route');
});

test('2a.static.client-route-with-view: / with the library view in its query, an artist’s comma escaped, is the shell, no-cache', async (t) => {
	const server = await startServer(t);
	// The view as the app writes it (Phase 5, section 1: short keys, a comma inside a value escaped as
	// %2C): a search, a sort and an artist of the index with a comma in the name.
	const artist = (await printing('me2', '199')).artist ?? ''; // Edward P. Beard, Jr.
	assert.ok(artist.includes(','), artist);
	const view = new URLSearchParams({ q: 'neo 172', sort: 'name', artist: artist.replaceAll(',', '%2C') });

	await assertShell(server, `/?${view}`);
});
