import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { bounded, photo, printing, rows, type Server, startServer } from '../harness/server.ts';

// Phase 5, Checklist, Server: "Fail-fast startup; graceful shutdown". The server shuts down on the signal
// by its own handling of it (it ends by itself, not killed by the signal), and the requests already in
// flight are answered in full. No exit code and no time are stated.

/** A reply on the wire once all of it has come: its status and its JSON body. */
function whole(bytes: Buffer): { status: number; body: Record<string, unknown> } | null {
	const head = bytes.indexOf('\r\n\r\n');
	if (head < 0) return null;
	const text = bytes.subarray(0, head).toString('latin1');
	const length = Number(/^content-length: *(\d+)/im.exec(text)?.[1]);
	if (bytes.length < head + 4 + length) return null;
	const body = bytes.subarray(head + 4, head + 4 + length).toString('utf8');
	return { status: Number(text.split(' ')[1]), body: JSON.parse(body) };
}

/**
 * A POST in flight: its head, with `Expect: 100-continue` so that the server says when it has taken the
 * request in, then half of its body. `rest()` sends the other half and gives the reply.
 */
async function begun(server: Server, target: string, body: Buffer) {
	const socket = net.connect(server.port, '127.0.0.1');
	socket.on('error', () => {}); // a connection the server ends shows as `close` below
	let received = Buffer.alloc(0);
	socket.on('data', (d: Buffer) => {
		received = Buffer.concat([received, d]);
	});
	const arrived = (what: string, done: () => boolean) =>
		bounded(
			what,
			new Promise<void>((resolve, reject) => {
				const check = () => done() && resolve();
				const closed = () => reject(new Error(`${what}: the server closed the connection`));
				socket.on('data', check);
				socket.on('close', closed);
				check();
				if (socket.destroyed) closed();
			}),
		);
	socket.write(
		`POST ${target} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nContent-Type: image/jpeg\r\n` +
			`Content-Length: ${body.length}\r\nExpect: 100-continue\r\n\r\n`,
	);
	await arrived('100 Continue', () => received.includes('\r\n\r\n'));
	assert.match(received.toString('latin1'), /^HTTP\/1\.1 100 /, 'the server has taken the request in');
	socket.write(body.subarray(0, body.length >> 1));
	return {
		async rest() {
			const after = received.indexOf('\r\n\r\n') + 4; // the 100 Continue
			socket.write(body.subarray(body.length >> 1));
			await arrived(`the reply to POST ${target}`, () => whole(received.subarray(after)) !== null);
			socket.destroy();
			return whole(received.subarray(after))!;
		},
	};
}

/**
 * `signal` while a POST is in flight: its request taken in and its body still coming. The rest of the
 * body goes only once the server has logged the signal, so the request is in flight at the signal
 * however fast or slow the test runs, and all of its work comes after it.
 */
async function signalledInFlight(t: TestContext, signal: NodeJS.Signals, target: string, body: Buffer) {
	const server = await startServer(t);
	const inFlight = await begun(server, target, body);

	const stopped = server.stop(signal);
	const taken = await Promise.race([
		server.waitForOutput(new RegExp(`${signal} received`)).then(() => true),
		stopped.then(() => false),
	]);
	if (!taken) {
		const { code, signal: by } = await stopped;
		assert.fail(`the server ended without taking the ${signal} in (exit code ${code}, signal ${by})`);
	}
	const reply = await inFlight.rest();
	const exit = await stopped;

	return { server, reply, exit };
}

test('2a.process.stop.sigterm-in-flight: on SIGTERM while an identify is in flight, the identify is answered in full, then the server shuts itself down: it ends by itself, not killed by the signal', async (t) => {
	const { reply, exit } = await signalledInFlight(
		t,
		'SIGTERM',
		'/api/identify',
		fs.readFileSync(photo('empty.jpg')),
	);

	// README.md, API: an identify answers its confidence and top-5 candidates.
	assert.equal(reply.status, 200);
	assert.equal((reply.body.candidates as unknown[]).length, 5, 'an IdentifyResponse');
	assert.equal(exit.signal, null, `it ends by itself, not by the SIGTERM (exit code ${exit.code})`);
});

test('2a.process.stop.sigint-in-flight: on SIGINT (Ctrl-C) while an identify is in flight, the identify is answered in full, then the server shuts itself down: it ends by itself, not killed by the signal', async (t) => {
	const { reply, exit } = await signalledInFlight(
		t,
		'SIGINT',
		'/api/identify',
		fs.readFileSync(photo('empty.jpg')),
	);

	assert.equal(reply.status, 200);
	assert.equal((reply.body.candidates as unknown[]).length, 5, 'an IdentifyResponse');
	assert.equal(exit.signal, null, `it ends by itself, not by the SIGINT (exit code ${exit.code})`);
});

test('2a.process.stop.upload-completes: on SIGTERM while a scan’s photo is still being uploaded, the upload is finished and answered 201 with the card and its whole photo stored, then the server shuts itself down: it ends by itself', async (t) => {
	const titan = await printing('m11', '146');
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));

	const { server, reply, exit } = await signalledInFlight(
		t,
		'SIGTERM',
		`/api/cards?card_id=upload-a&scryfall_id=${titan.scryfall_id}&foil=0`,
		jpeg,
	);

	// Phase 5, REST API: POST /api/cards answers 201 AddCardResponse.
	assert.deepEqual(
		[reply.status, (reply.body.card as { card_id: string } | undefined)?.card_id],
		[201, 'upload-a'],
		`the upload answered: ${JSON.stringify(reply.body)}`,
	);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.scryfall_id, r.count]),
		[['upload-a', titan.scryfall_id, 1]],
		'the card stored',
	);
	assert.ok(
		fs.readFileSync(path.join(server.dataDir, 'scans', 'upload-a.jpg')).equals(jpeg),
		'its photo, whole',
	);
	assert.equal(exit.signal, null, `it ends by itself, not by the SIGTERM (exit code ${exit.code})`);
});
