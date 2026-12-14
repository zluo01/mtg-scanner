/**
 * The find worker: a worker thread started by `find.ts`, beside the scan worker (Phase 5, Experiment 12). It
 * loads the detector, which stays loaded, says it is ready, then works through the photos it is given, one at a
 * time, in the order they arrive: the photo decoded, the detector run and the card cut out all on this thread,
 * so none of it holds the server's own, nor the scan worker's. It answers each photo by its number, with how
 * many cards were found and the cut-out, or with why it failed, and ends when told to.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { toWorkerFailure } from './errors.ts';
import {
	createDetector,
	type FindWorkerData,
	type FindWorkerOrder,
	type FindWorkerReply,
	findCard,
} from './find.ts';

const { modelPath } = workerData as FindWorkerData;
const port = parentPort!;
const reply = (message: FindWorkerReply) => port.postMessage(message);

const detector = createDetector(modelPath);
/** The work under way, the detector's loading or the photos given: an order to end waits for it. */
let busy: Promise<unknown> = detector.then(() => reply({ loaded: true }));

port.on('message', (order: FindWorkerOrder) => {
	if ('end' in order) {
		// The thread ends itself between two pieces of work. Ended from outside while the detector loads or runs,
		// which is native code, it would take the whole process down (the runtime's binding aborts).
		void busy.finally(() => process.exit(0));
		return;
	}
	busy = busy.then(async () => {
		try {
			reply({ id: order.id, ...(await findCard(order.photo, await detector)) });
		} catch (err) {
			reply({ id: order.id, failed: toWorkerFailure(err) });
		}
	});
});
