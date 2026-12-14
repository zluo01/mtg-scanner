/**
 * How the server stops: on SIGINT or SIGTERM, or when the scan worker or the find worker stops by itself. The
 * whole order of a stop is here; `index.ts` only calls it.
 */
import type { Server } from 'node:http';

/** How long the requests in flight are given, once the server is told to stop. */
const LIMIT_MS = 3000;

/** What a stop ends: the server's connections, the worker threads, the database. */
export interface Stoppable {
	server: Server;
	workers: { close(): Promise<void> }[];
	cards: { close(): void };
}

const stopping = new WeakSet<Server>();

/**
 * Stop the server, once. It takes no new connection and answers the requests in flight; once they are
 * answered, or at the limit, the workers are told to end and waited for (each answers the work in its hand).
 * Then the connections still open are closed, then the database, and the process exits with `code`. Never
 * exit while a worker is in its model's work: onnxruntime-node aborts the process.
 */
export async function shutDown({ server, workers, cards }: Stoppable, code: number): Promise<void> {
	if (stopping.has(server)) return;
	stopping.add(server);
	const closed = new Promise<void>((resolve) => server.close(() => resolve()));
	let limit: ReturnType<typeof setTimeout> | undefined;
	const reached = new Promise<void>((resolve) => {
		limit = setTimeout(resolve, LIMIT_MS);
	});
	await Promise.race([closed, reached]);
	clearTimeout(limit);
	await Promise.all(workers.map((worker) => worker.close()));
	server.closeAllConnections();
	await closed;
	cards.close();
	process.exit(code);
}
