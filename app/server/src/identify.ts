/**
 * Embed a card photo and look up its nearest printings in the visual index.
 *
 * The work of a scan (the photo made into the model's input, the model's passes, the search of the index)
 * runs in the scan worker, a worker thread (`scan-worker.ts`), never on the server's own thread: a pass holds
 * the thread it runs on, and the server goes on answering while a scan is worked on (Phase 6, decision 38).
 * The worker holds the one model, loaded for as long as the server runs, and the index, read here and handed
 * to it; it takes the scans one at a time, in the order they arrive (Phase 5, Experiment 10). The metadata
 * stays here.
 */
import { Worker } from 'node:worker_threads';
import { HTTPException } from 'hono/http-exception';
import type { Embedder } from './embedder.ts';
import { type FlatIndex, type Hit, readFlatIndex } from './faiss.ts';
import type { CardMetadata } from './metadata.ts';

export interface ScoredCard {
	card: CardMetadata;
	similarity: number;
}

export interface CardIdentifier {
	/** Number of printings in the index. */
	readonly indexed: number;
	/** Top-`k` printings for the image, best first. */
	identify(image: Uint8Array, k: number): Promise<ScoredCard[]>;
}

/**
 * The best `k` index rows for the photo. If the best hit scores below `rotateRetryBelow`, the photo is
 * embedded again rotated 180° and the orientation that scores higher is kept. Cards photographed upside down
 * are otherwise misidentified, and the retry only costs a second pass on weak matches. Runs in the worker.
 */
export async function bestRows(
	embedder: Embedder,
	index: FlatIndex,
	image: Uint8Array,
	k: number,
	rotateRetryBelow = Number.NEGATIVE_INFINITY,
): Promise<Hit[]> {
	let hits = index.search(await embedder.embed(image), k);
	const best = hits[0]?.score ?? Number.NEGATIVE_INFINITY;
	if (best < rotateRetryBelow) {
		const rotated = index.search(await embedder.embed(image, { rotate180: true }), k);
		if ((rotated[0]?.score ?? Number.NEGATIVE_INFINITY) > best) hits = rotated;
	}
	return hits;
}

/** Works through one scan: the best `k` index rows for a photo, both its passes included. */
export type Scanner = (image: Uint8Array, k: number) => Promise<Hit[]>;

export class OnnxCardIdentifier implements CardIdentifier {
	readonly indexed: number;
	#metadata: CardMetadata[];
	#scan: Scanner;
	/** The last scan given its turn, answered or failed: the next one waits for it. */
	#turn: Promise<unknown> = Promise.resolve();

	/** `ntotal` is the number of vectors in the scanner's index: one per metadata row. */
	constructor(scan: Scanner, ntotal: number, metadata: CardMetadata[]) {
		if (ntotal !== metadata.length) {
			throw new Error(`Index has ${ntotal} vectors but metadata has ${metadata.length} rows`);
		}
		this.#scan = scan;
		this.#metadata = metadata;
		// Printings, not index rows: a two-faced card has a row per face, a renumbered one a row per number.
		this.indexed = new Set(metadata.map((m) => m.scryfall_id)).size;
	}

	/**
	 * Scans are worked on one at a time, through both their passes, in the order they arrive: each waits until
	 * the scan before it is answered, failed or not.
	 */
	async identify(image: Uint8Array, k: number): Promise<ScoredCard[]> {
		const hits = this.#turn.then(() => this.#scan(image, k));
		this.#turn = hits.catch(() => {});
		return (await hits).map((h) => ({ card: this.#metadata[h.index]!, similarity: h.score }));
	}
}

/** The files of a scan: the index and the model. */
export interface ScanFiles {
	indexPath: string;
	modelPath: string;
	/** See `bestRows`. */
	rotateRetryBelow?: number;
}

/** What the scan worker is started with (`workerData`). */
export interface ScanWorkerData {
	modelPath: string;
	rotateRetryBelow?: number;
}

/**
 * A message to the scan worker: the index, once it is read (its vectors are in shared memory, so they are not
 * copied); a scan; or the order to end once the work under way is done.
 */
export type ScanWorkerOrder =
	| { index: { dim: number; vectors: Float32Array } }
	| { image: Uint8Array; k: number }
	| { end: true };

/** A message from the scan worker: it has loaded the model, or the answer to the scan it was given. */
export type ScanWorkerReply =
	| { loaded: true }
	| { hits: Hit[] }
	| { failed: { message: string; stack?: string; status?: HTTPException['status'] } };

export interface ScanWorker {
	/** Gives the worker a scan, one at a time: `OnnxCardIdentifier` gives each its turn. */
	scan: Scanner;
	/** The vectors in the index. */
	ntotal: number;
	/**
	 * End the worker thread once the work in its hand is done (a scan in hand is answered); resolves when it has
	 * ended. A scan given to it once it is told to end, as one still waiting is when the scan before it is
	 * answered, is refused: 503 "The server is stopping".
	 */
	close(): Promise<void>;
}

/**
 * Start the scan worker (`scan-worker.ts`), which loads the model, read the index meanwhile and give it to the
 * worker, and resolve once the worker is ready; reject with its failure to load, once it has ended. If the
 * worker stops later by itself, it fails the scan in its hand and every scan given to it after, and `stopped`
 * is called with why: the server cannot scan any more, and the caller decides what becomes of it.
 */
export async function startScanWorker(
	{ indexPath, modelPath, rotateRetryBelow }: ScanFiles,
	{ stopped }: { stopped?: (why: Error) => void } = {},
): Promise<ScanWorker> {
	// Stops onnxruntime's telemetry upload; set on the main thread, as a worker's setting never reaches it.
	process.env.ORT_DISABLE_TELEMETRY = '1';
	const data: ScanWorkerData = { modelPath, rotateRetryBelow };
	const worker = new Worker(new URL('./scan-worker.ts', import.meta.url), { workerData: data });
	// A photo's bytes are copied to the worker, and the caller's are left as they were.
	const order = (message: ScanWorkerOrder) => worker.postMessage(message);
	/** The scan in hand: the next is given only once it is answered. */
	let inHand: { answered: (hits: Hit[]) => void; failed: (err: Error) => void } | null = null;
	let gone: Error | null = null;
	let ready = false;
	let closing = false;
	let ended!: () => void;
	const exited = new Promise<void>((resolve) => {
		ended = resolve;
	});

	const loaded = new Promise<void>((resolve, reject) => {
		worker.on('message', (reply: ScanWorkerReply) => {
			if ('loaded' in reply) {
				ready = true;
				return resolve();
			}
			// Node posts on this port too: under `node --watch` (make dev), the files the worker imports.
			if (!('hits' in reply || 'failed' in reply)) return;
			const scan = inHand!;
			inHand = null;
			if ('hits' in reply) return scan.answered(reply.hits);
			// An error does not cross between threads as its own class: a refusal is made a refusal again.
			const { message, stack, status } = reply.failed;
			const err = status === undefined ? new Error(message) : new HTTPException(status, { message });
			if (stack !== undefined) err.stack = stack;
			scan.failed(err);
		});
		// An exception the worker did not catch, such as a model it cannot load; 'exit' follows.
		worker.on('error', (err) => {
			gone ??= err as Error;
		});
		worker.on('exit', (code) => {
			gone ??= new Error(
				closing ? 'The scan worker was closed' : `The scan worker stopped (exit code ${code})`,
			);
			inHand?.failed(gone);
			inHand = null;
			ended();
			if (!ready) reject(gone);
			else if (!closing) stopped?.(gone);
		});
	});
	// Awaited below, unless the index could not be read first: then the worker is closed before it is ready, and
	// that is the index's failure, not the worker's.
	loaded.catch(() => {});

	const scan: Scanner = (image, k) =>
		new Promise((answered, failed) => {
			// Told to end, the worker takes no more scans: the server is stopping.
			if (closing) return failed(new HTTPException(503, { message: 'The server is stopping' }));
			if (gone) return failed(gone);
			inHand = { answered, failed };
			order({ image, k });
		});

	// Told to end, not terminated: a thread ended from outside while its model loads or runs, which is native
	// code, takes the whole process down (onnxruntime-node's binding aborts), and so does the process ending
	// while the worker is in that work. It ends itself once the work under way is done.
	const close = async () => {
		closing = true;
		order({ end: true });
		await exited;
	};
	try {
		const index = await readFlatIndex(indexPath);
		order({ index: { dim: index.dim, vectors: index.vectors } });
		await loaded;
		return { scan, ntotal: index.ntotal, close };
	} catch (err) {
		await close();
		throw err;
	}
}
