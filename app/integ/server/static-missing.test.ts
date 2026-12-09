import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD } from '../harness/config.ts';
import { raw, type Server, startServer } from '../harness/server.ts';

// app.ts: "Single-page app: every other GET renders the shell, except paths that look like files (a
// missing hashed asset must be a 404, not HTML)".

/** A file the build does not hold: a 404, and not the shell or any other HTML. */
async function assertMissing(server: Server, target: string): Promise<void> {
	assert.equal(fs.existsSync(path.join(BUILD, target)), false, `the build holds no ${target}`);
	const reply = await raw(server, `GET ${target} HTTP/1.1`);
	assert.equal(reply.status, 404, target);
	assert.ok(!reply.body.equals(fs.readFileSync(path.join(BUILD, 'index.html'))), `${target}: not the shell`);
	assert.doesNotMatch(reply.headers['content-type'] ?? '', /html/, `${target}: not HTML`);
}

test('2a.static.missing-hashed-asset: a hashed script of an older build is a 404, not the shell', async (t) => {
	await assertMissing(await startServer(t), '/assets/index-OLDHASH.js');
});

test('2a.static.missing-file: a missing image and the favicon the build does not have are each a 404, not the shell', async (t) => {
	const server = await startServer(t);
	await assertMissing(server, '/missing.png');
	await assertMissing(server, '/favicon.ico');
});
