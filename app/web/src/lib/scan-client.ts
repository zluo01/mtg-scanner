/**
 * The page's side of finding a photo's card: the photo is handed to the shrink worker (`shrink-worker.ts`),
 * which decodes, shrinks and encodes it off the page's thread; the JPEG is sent to the server, which finds the
 * card and answers with its cut-out (`POST /api/find`); the page gives the cut-out its id and its preview.
 *
 * The worker's code is inlined into the page's own script by Vite (`?worker&inline`, its guide, "Web Workers":
 * the worker built as a string of the script and started from it), so a page always has the worker of the build
 * it was loaded from, whatever build the server holds by the time the scanner is first opened (Phase 5,
 * Experiment 12). It is started on first use.
 */
import { api } from './api.ts';
import { newCardId } from './ids.ts';
import type { CutOut } from './scan-queue.ts';
import ShrinkWorker from './shrink-worker.ts?worker&inline';

type Answer = { id: number; jpeg?: Blob; error?: string };

let worker: Worker | null = null;
let asked = 0;
const waiting = new Map<number, { resolve: (jpeg: Blob) => void; reject: (err: Error) => void }>();

function start(): Worker {
	const w = new ShrinkWorker();
	w.onmessage = ({ data }: MessageEvent<Answer>) => {
		const asker = waiting.get(data.id);
		waiting.delete(data.id);
		if (data.jpeg) asker?.resolve(data.jpeg);
		else asker?.reject(new Error(data.error));
	};
	// The worker did not start or failed outside a message: what waits on it fails, and the next photo starts a
	// new one.
	w.onerror = (e) => {
		for (const asker of waiting.values()) asker.reject(new Error(e.message || 'The scanner did not start'));
		waiting.clear();
		w.terminate();
		worker = null;
	};
	return w;
}

/** The photo shrunk in the worker, as the JPEG sent to the server. */
function shrink(photo: Blob): Promise<Blob> {
	worker ??= start();
	const id = ++asked;
	const shrunk = new Promise<Blob>((resolve, reject) => waiting.set(id, { resolve, reject }));
	worker.postMessage({ id, photo });
	return shrunk;
}

/** How many cards the photo holds, and the card cut out of it when it holds one. */
export async function cutPhoto(photo: Blob): Promise<{ found: number; card: CutOut | null }> {
	const { found, jpeg } = await api.find(await shrink(photo));
	return { found, card: jpeg ? { cardId: newCardId(), jpeg, previewUrl: URL.createObjectURL(jpeg) } : null };
}

/** A cut-out no longer kept: its preview's object URL let go. */
export function releaseCutOut(card: CutOut): void {
	URL.revokeObjectURL(card.previewUrl);
}
