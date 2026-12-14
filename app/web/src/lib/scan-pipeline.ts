/**
 * A photo -> the JPEG the server finds its card in (`POST /api/find`): decoded with its orientation applied,
 * shrunk, and encoded again. Runs in the shrink worker (`shrink-worker.ts`), off the page's thread.
 */

/** Longest side a photo is reduced to before it is sent (plenty for a 488x680 crop). */
const MAX_PHOTO_SIDE = 2048;
/** The quality of the JPEG sent, measured against the cut-outs made before it (Phase 5, Experiment 12). */
const QUALITY = 0.9;

/** The photo, shrunk to 2048 px on its longest side, as a JPEG. */
export async function shrinkPhoto(photo: Blob): Promise<Blob> {
	const bitmap = await fileToBitmap(photo);
	try {
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('2D canvas unavailable');
		ctx.drawImage(bitmap, 0, 0);
		return await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
	} finally {
		bitmap.close();
	}
}

/**
 * Decode a photo honouring EXIF orientation, downscaled so that phone
 * photos (12-48 MP) stay within canvas limits and travel quickly.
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
