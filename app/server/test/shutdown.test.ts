import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mock, test } from 'node:test';
import { shutDown } from '../src/shutdown.ts';

// Phase 5, Server environment: the order of a stop.
test('a stop answers the requests in flight; at the limit it waits for the scan worker and the find worker, so that the work in their hands is answered, then closes the connections still open and the database, and exits', async (t) => {
	let arrive: (res: http.ServerResponse) => void = () => {};
	const server = http.createServer((_req, res) => arrive(res));
	await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
	t.after(() => server.closeAllConnections());
	const { port } = server.address() as AddressInfo;
	// Kept alive, as a browser keeps its connections.
	const agent = new http.Agent({ keepAlive: true });
	const inFlight = async () => {
		const arrived = new Promise<http.ServerResponse>((resolve) => {
			arrive = resolve;
		});
		const answer = new Promise<string>((resolve, reject) => {
			http
				.get({ port, host: '127.0.0.1', agent }, (res) => res.setEncoding('utf8').on('data', resolve))
				.on('error', reject);
		});
		return { answer, res: await arrived };
	};
	// Answered before the limit; work in a worker's hand at the limit; still open when the workers have ended.
	const [early, inHand, open] = [await inFlight(), await inFlight(), await inFlight()];

	const events: string[] = [];
	/** A worker that, told to end, ends when the test says so. */
	const workerNamed = (name: string) => {
		let told = () => {};
		let ended = () => {};
		const toldToEnd = new Promise<void>((resolve) => {
			told = resolve;
		});
		return {
			toldToEnd,
			end: () => ended(),
			close: () => {
				events.push(`${name} told to end`);
				told();
				return new Promise<void>((resolve) => {
					ended = resolve;
				});
			},
		};
	};
	const [scanWorker, findWorker] = [workerNamed('scan worker'), workerNamed('find worker')];
	const cards = { close: () => void events.push('database closed') };
	// Faked until the stop has exited, not until the test ends: a stop still running after a failed check
	// would otherwise end the test process with the real exit, and the failure would not be reported.
	const exited = new Promise<void>((resolve) => {
		mock.method(process, 'exit', (code?: number) => {
			events.push(`exit ${code}`);
			resolve();
		});
	});
	t.mock.timers.enable({ apis: ['setTimeout'] });

	void shutDown({ server, workers: [scanWorker, findWorker], cards }, 1);
	early.res.end('early');
	assert.equal(await early.answer, 'early');
	assert.deepEqual(events, [], 'nothing ends before the limit while requests are in flight');

	t.mock.timers.runAll();
	await Promise.all([scanWorker.toldToEnd, findWorker.toldToEnd]);
	assert.deepEqual(events, ['scan worker told to end', 'find worker told to end']);
	assert.equal(open.res.socket?.destroyed, false, 'no connection closed before the workers end');
	const reset = assert.rejects(open.answer, { code: 'ECONNRESET' });
	inHand.res.end('in hand');
	assert.equal(await inHand.answer, 'in hand');
	// One worker ended, the other still in its work: nothing more is closed.
	scanWorker.end();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(open.res.socket?.destroyed, false, 'no connection closed before both workers end');
	findWorker.end();
	await exited;
	mock.restoreAll();
	assert.deepEqual(events, [
		'scan worker told to end',
		'find worker told to end',
		'database closed',
		'exit 1',
	]);
	await reset;
});
