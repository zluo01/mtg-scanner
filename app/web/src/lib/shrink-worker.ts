/**
 * The shrink worker: a photo decoded, shrunk and encoded as the JPEG the server finds its card in
 * (`scan-pipeline.ts`), off the page's thread (Phase 5, Experiment 12). It holds no model. The page's side is
 * `scan-client.ts`.
 */
import { shrinkPhoto } from './scan-pipeline.ts';

self.onmessage = async ({ data: { id, photo } }: MessageEvent<{ id: number; photo: Blob }>) => {
	try {
		postMessage({ id, jpeg: await shrinkPhoto(photo) });
	} catch (err) {
		postMessage({ id, error: err instanceof Error ? err.message : String(err) });
	}
};
