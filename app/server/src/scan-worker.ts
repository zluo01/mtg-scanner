/**
 * A scan worker: a worker thread started by `identify.ts` (Phase 6, decision 38). It loads the model, a copy
 * of its own, and is given the index, which the server reads once into memory every worker shares; it says it
 * is ready, then works through the scans it is given, one at a time: the photo made into the model's input,
 * the model's passes and the search of the index all run here, on this thread, so none of them holds the
 * server's own. It answers each scan with the best index rows, or with why it failed, and ends when told to.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { HTTPException } from 'hono/http-exception';
import { createEmbedder, type Embedder } from './embedder.ts';
import { FlatIndex } from './faiss.ts';
import { bestRows, type ScanWorkerData, type ScanWorkerOrder, type ScanWorkerReply } from './identify.ts';

const { modelPath, rotateRetryBelow } = workerData as ScanWorkerData;
const port = parentPort!;
const reply = (message: ScanWorkerReply) => port.postMessage(message);

const model = createEmbedder(modelPath);
let ready: Promise<{ index: FlatIndex; embedder: Embedder }> | undefined;
/** The work under way, the model's loading or a scan: an order to end waits for it. */
let busy: Promise<unknown> = model;

port.on('message', (order: ScanWorkerOrder) => {
	if ('end' in order) {
		// The thread ends itself between two pieces of work. Ended from outside while the model loads or runs,
		// which is native code, it would take the whole process down (the runtime's binding aborts).
		void busy.finally(() => process.exit(0));
	} else if ('index' in order) {
		ready = model.then((embedder) => {
			const index = new FlatIndex(order.index.dim, order.index.vectors);
			if (index.dim !== embedder.dim) {
				throw new Error(`Index dim ${index.dim} != embedder dim ${embedder.dim}`);
			}
			reply({ loaded: true });
			return { index, embedder };
		});
		busy = ready;
	} else {
		busy = scan(order.image, order.k);
	}
});

async function scan(image: Uint8Array, k: number): Promise<void> {
	const { index, embedder } = await ready!;
	try {
		reply({ hits: await bestRows(embedder, index, image, k, rotateRetryBelow) });
	} catch (err) {
		const { message, stack } = err as Error;
		reply({ failed: { message, stack, status: err instanceof HTTPException ? err.status : undefined } });
	}
}
