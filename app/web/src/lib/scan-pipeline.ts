/**
 * A photo -> the card found in it, rectified and JPEG-encoded, ready for
 * `POST /api/identify`. Runs in the scan worker (`scan-worker.ts`), off the
 * page's thread.
 */
import { canvasToJpeg, type Quad, rectifyCard } from './rectify.ts';
import { detectCards } from './yolo.ts';

/** Longest side a photo is reduced to before detection (plenty for a 488x680 crop). */
const MAX_PHOTO_SIDE = 2048;

/**
 * How many cards the photo holds, and the JPEG of the card cut out of it
 * when it holds exactly one. One photo is one card (Phase 6, decision 30): a
 * photo with none or several is not taken, so nothing of it is cut out.
 */
export async function cutOut(
	source: ImageBitmap,
	detect: (source: ImageBitmap) => Promise<Quad[]> = detectCards,
): Promise<{ found: number; jpeg: Blob | null }> {
	const cards = await detect(source);
	if (cards.length !== 1) return { found: cards.length, jpeg: null };
	return { found: 1, jpeg: await canvasToJpeg(rectifyCard(source, cards[0]!), 0.9) };
}

/**
 * Decode a photo honouring EXIF orientation, downscaled so that phone
 * photos (12-48 MP) stay within canvas limits and rectify quickly.
 */
export async function fileToBitmap(file: Blob): Promise<ImageBitmap> {
	const full = await createImageBitmap(file, { imageOrientation: 'from-image' });
	const longest = Math.max(full.width, full.height);
	if (longest <= MAX_PHOTO_SIDE) return full;
	const scale = MAX_PHOTO_SIDE / longest;
	const small = await createImageBitmap(full, {
		resizeWidth: Math.round(full.width * scale),
		resizeHeight: Math.round(full.height * scale),
		resizeQuality: 'high',
	});
	full.close();
	return small;
}
