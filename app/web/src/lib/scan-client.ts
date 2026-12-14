/**
 * The page's side of the scan worker (`scan-worker.ts`): a photo is handed to the worker, which prepares it
 * off the page's thread, and the card's JPEG comes back; the page gives it its id and its preview. The worker
 * is started on first use, the way Vite builds a worker (`new Worker(new URL(...), { type: 'module' })`).
 */
import { newCardId } from './ids.ts';
import type { CutOut } from './scan-queue.ts';

type Answer = { id: number; found?: number; jpeg?: Blob | null; error?: string };

let worker: Worker | null = null;
let asked = 0;
const waiting = new Map<number, { resolve: (answer: Answer) => void; reject: (err: Error) => void }>();

function start(): Worker {
	const w = new Worker(new URL('./scan-worker.ts', import.meta.url), { type: 'module' });
	w.onmessage = ({ data }: MessageEvent<Answer>) => {
		const asker = waiting.get(data.id);
		waiting.delete(data.id);
		if (data.error === undefined) asker?.resolve(data);
		else asker?.reject(new Error(data.error));
	};
	// The worker did not start (its script did not load) or failed outside a message: what waits on it fails,
	// and the next ask starts a new one.
	w.onerror = (e) => {
		for (const asker of waiting.values()) asker.reject(new Error(e.message || 'The scanner did not start'));
		waiting.clear();
		w.terminate();
		worker = null;
	};
	return w;
}

/** A message to the worker, answered by its id: with a photo, its card; without, once the detector is loaded. */
function ask(photo?: Blob): Promise<Answer> {
	worker ??= start();
	const id = ++asked;
	const sent = new Promise<Answer>((resolve, reject) => waiting.set(id, { resolve, reject }));
	worker.postMessage({ id, photo });
	return sent;
}

/** The detector loaded in the worker (the scanner warms it when it opens). */
export async function loadDetector(): Promise<void> {
	await ask();
}

/** How many cards the photo holds, and the card cut out of it when it holds one. */
export async function cutPhoto(photo: Blob): Promise<{ found: number; card: CutOut | null }> {
	const { found = 0, jpeg = null } = await ask(photo);
	return { found, card: jpeg ? { cardId: newCardId(), jpeg, previewUrl: URL.createObjectURL(jpeg) } : null };
}

export function releaseDetection(card: CutOut): void {
	URL.revokeObjectURL(card.previewUrl);
}
