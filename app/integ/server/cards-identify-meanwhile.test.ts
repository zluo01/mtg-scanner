import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD, RUNS, TRAINING } from '../harness/config.ts';
import { bounded, printing, request, startServer } from '../harness/server.ts';

// Phase 6, open decision 38: nothing may hold the server's event loop; the model and the search of the index
// run in the scan worker, and the server goes on answering while a scan is worked on.
//
// Another device's requests are sent once the scan's photo has been sent, and must be answered in full before
// the scan is: no time is typed in, only an order, which a slower machine keeps, since there the scan's pass
// takes longer too. A request answered in one turn of the server's thread, like the library, can slip in
// before the pass begins: the photo is decoded off that thread, in a server that holds it through the pass as
// well. So the library alone cannot tell such a server. A file of 10 MiB is served in parts of 64 KiB, each
// needing a turn of the thread: a server held through the pass serves it whole only after the scan. (Until
// Phase 5, Experiment 12, that file was the detector model, which the server served to the browser; the page's
// own script, about 190 KB in three parts, is too small for the order to show.)

/** A file of 10 MiB, in a copy of the run's build served as the web root, as the detector model once was. */
const LARGE = randomBytes(10 * 1024 * 1024);

test('2a.cards.identify.meanwhile: while a scan is worked on, the server answers another device: its library and a file of 10 MiB, asked for once the scan’s photo has been sent, are answered in full before the scan is', async (t) => {
	const dist = path.join(fs.mkdtempSync(path.join(RUNS, 'web-')), 'dist');
	fs.cpSync(BUILD, dist, { recursive: true });
	fs.writeFileSync(path.join(dist, 'assets', 'large-0000.bin'), LARGE);
	const server = await startServer(t, { env: { WEB_DIST: dist } });
	const titan = await printing('m11', '146');
	// A rectified card, the photo the app sends.
	const card = fs.readFileSync(path.join(TRAINING, '_data/scryfall/images/m11-146.jpg'));
	const download = () =>
		bounded(
			'GET /assets/large-0000.bin',
			fetch(`${server.url}/assets/large-0000.bin`).then(async (r) => Buffer.from(await r.arrayBuffer())),
		);
	// Once before, from a server at rest: the file whole, and read from the disk before the scan.
	assert.ok((await download()).equals(LARGE), 'the file, whole');

	// The order in which the replies came in full.
	const order: string[] = [];
	const done =
		(what: string) =>
		<T>(reply: T) => {
			order.push(what);
			return reply;
		};
	let photoSent = () => {};
	const sent = new Promise<void>((resolve) => {
		photoSent = resolve;
	});
	const scan = bounded(
		'the scan',
		new Promise<{ status: number; body: { candidates: { scryfall_id: string }[] } }>((resolve, reject) => {
			const req = http.request(
				`${server.url}/api/identify`,
				{ method: 'POST', headers: { 'content-type': 'image/jpeg' } },
				(res) => {
					const parts: Buffer[] = [];
					res.on('data', (part: Buffer) => parts.push(part));
					res.on('end', () =>
						resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(parts).toString()) }),
					);
				},
			);
			req.on('error', reject);
			// The callback comes once the whole photo has been handed to the connection.
			req.end(card, photoSent);
		}),
	).then(done('the scan'));
	await sent;
	const [library, file] = await Promise.all([
		request(server, '/api/library').then(done('library')),
		download().then(done('the file')),
	]);
	const answer = await scan;

	assert.deepEqual([library.status, library.body], [200, { cards: [] }]);
	assert.ok(file.equals(LARGE), 'the file, whole');
	assert.equal(order.at(-1), 'the scan', `answered in full in the order: ${order.join(', ')}`);
	assert.equal(answer.status, 200);
	assert.equal(answer.body.candidates[0]?.scryfall_id, titan.scryfall_id, 'the scan’s own answer');
});
