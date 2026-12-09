/**
 * Camera frame or uploaded photo -> the card found in it, rectified and
 * JPEG-encoded, ready for `POST /api/identify`.
 */
import { newCardId } from './ids.ts';
import { canvasToJpeg, rectifyCard } from './rectify.ts';
import { detectCards, type ImageSource, type OrientedBox } from './yolo.ts';

/** Longest side a photo is reduced to before detection (plenty for a 488x680 crop). */
const MAX_PHOTO_SIDE = 2048;

export interface DetectedCard {
	/** Client-generated id; becomes the library `card_id`. */
	cardId: string;
	box: OrientedBox;
	/** Rectified 488x680 JPEG. */
	jpeg: Blob;
	/** Object URL of `jpeg` for previews. Release with `releaseDetection`. */
	previewUrl: string;
}

/**
 * How many cards the photo holds, and the card cut out of it when it holds
 * exactly one. One photo is one card (Phase 6, decision 30): a photo with
 * none or several is not taken, so nothing of it is cut out.
 */
export async function detectAndRectify(
	source: ImageSource,
	detect: (source: ImageSource) => Promise<OrientedBox[]> = detectCards,
): Promise<{ found: number; card: DetectedCard | null }> {
	const boxes = await detect(source);
	if (boxes.length !== 1) return { found: boxes.length, card: null };
	const box = boxes[0]!;
	const jpeg = await canvasToJpeg(rectifyCard(source, box.corners), 0.9);
	return { found: 1, card: { cardId: newCardId(), box, jpeg, previewUrl: URL.createObjectURL(jpeg) } };
}

export function releaseDetection(card: DetectedCard): void {
	URL.revokeObjectURL(card.previewUrl);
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
