import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD } from '../harness/config.ts';
import { type RawReply, raw, startServer } from '../harness/server.ts';

// Vite emits hashed file names under /assets/, so those are kept for good: Phase 5, REST API
// ("/assets/*, whose names are hashed, immutable"); app.ts ("those can be cached forever").

/** The file of this build's /assets/ whose name matches. */
function asset(name: RegExp): string {
	const found = fs.readdirSync(path.join(BUILD, 'assets')).filter((f) => name.test(f));
	assert.equal(found.length, 1, `one file of the build matches ${name}: ${found}`);
	return `/assets/${found[0]}`;
}

/** 200, the build's bytes, and the Cache-Control directives. */
function served(reply: RawReply, target: string): string[] {
	assert.equal(reply.status, 200, target);
	assert.ok(reply.body.equals(fs.readFileSync(path.join(BUILD, target))), `${target}: the build's file`);
	return (reply.headers['cache-control'] ?? '').split(',').map((d) => d.trim());
}

test('2a.static.asset-js: the hashed script is served with Cache-Control public, max-age=31536000, immutable', async (t) => {
	const server = await startServer(t);
	const target = asset(/^index-.+\.js$/);

	const directives = served(await raw(server, `GET ${target} HTTP/1.1`), target);

	assert.deepEqual(
		['public', 'max-age=31536000', 'immutable'].filter((d) => !directives.includes(d)),
		[],
		`${target}: Cache-Control ${directives}`,
	);
});

test('2a.static.asset-css: the hashed stylesheet is served immutable', async (t) => {
	const server = await startServer(t);
	const target = asset(/^index-.+\.css$/);

	const directives = served(await raw(server, `GET ${target} HTTP/1.1`), target);

	assert.ok(directives.includes('immutable'), `${target}: Cache-Control ${directives}`);
});

test('2a.static.asset-mjs: the onnxruntime loader (.mjs) is served immutable', async (t) => {
	const server = await startServer(t);
	const target = asset(/^ort-wasm-.+\.mjs$/);

	const directives = served(await raw(server, `GET ${target} HTTP/1.1`), target);

	assert.ok(directives.includes('immutable'), `${target}: Cache-Control ${directives}`);
});

test('2a.static.asset-wasm: the onnxruntime wasm is served as application/wasm, immutable', async (t) => {
	const server = await startServer(t);
	const target = asset(/^ort-wasm-.+\.wasm$/);

	const reply = await raw(server, `GET ${target} HTTP/1.1`);

	const directives = served(reply, target);
	assert.equal(reply.headers['content-type'], 'application/wasm');
	// Open decision 8: the build's .wasm, under /assets/, is still immutable.
	assert.ok(directives.includes('immutable'), `${target}: Cache-Control ${directives}`);
});
