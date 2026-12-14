/**
 * The scan worker: a photo's whole preparation off the page's thread (Phase 5, Experiment 11). The photo
 * decoded and shrunk, the card found by the detector, straightened and encoded as JPEG (`scan-pipeline.ts`);
 * the page gets back how many cards were found and the JPEG. A message without a photo only loads the
 * detector. The page's side is `scan-client.ts`.
 */
import { cutOut, fileToBitmap } from './scan-pipeline.ts';
import { loadDetector } from './yolo.ts';

self.onmessage = async ({ data: { id, photo } }: MessageEvent<{ id: number; photo?: Blob }>) => {
	try {
		if (!photo) {
			await loadDetector();
			postMessage({ id });
			return;
		}
		const bitmap = await fileToBitmap(photo);
		try {
			postMessage({ id, ...(await cutOut(bitmap)) });
		} finally {
			bitmap.close();
		}
	} catch (err) {
		postMessage({ id, error: err instanceof Error ? err.message : String(err) });
	}
};
