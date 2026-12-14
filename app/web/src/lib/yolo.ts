/**
 * Card detection in the browser with onnxruntime-web (wasm backend), in the scan worker (`scan-worker.ts`):
 * the run of the model is one call that holds its thread, so it is not the page's.
 *
 * The model (`/models/card-detector.onnx`, served by the API server) is a
 * YOLO26n-OBB trained on synthetic card scenes. It takes a `[1, 3, 640, 640]`
 * float tensor in `[0, 1]` and returns oriented boxes; decoding lives in
 * `yolo-decode.ts`.
 */

import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import * as ort from 'onnxruntime-web/wasm';
import type { Quad } from './rectify.ts';
import { boxCorners, decodeOutput, nms, normalizePortrait, type RawDetection } from './yolo-decode.ts';

const MODEL_URL = '/models/card-detector.onnx';
const IMGSZ = 640;
/** Minimum confidence to keep, IoU above which overlapping boxes are merged, and the cap on boxes. */
const CONF_THRESHOLD = 0.35;
const IOU_THRESHOLD = 0.5;
const MAX_DETECTIONS = 12;

let sessionPromise: Promise<ort.InferenceSession> | null = null;

/** Load (once) and cache the detector session. */
export function loadDetector(): Promise<ort.InferenceSession> {
	if (!sessionPromise) {
		ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl };
		sessionPromise = ort.InferenceSession.create(MODEL_URL, {
			executionProviders: ['wasm'],
			graphOptimizationLevel: 'all',
		}).catch((err) => {
			sessionPromise = null;
			throw err;
		});
	}
	return sessionPromise;
}

/** Scale-to-fit into a grey square and remember the transform. */
function letterbox(source: ImageBitmap) {
	const { width, height } = source;
	if (width === 0 || height === 0) throw new Error('Source image has no pixels yet');
	const scale = Math.min(IMGSZ / width, IMGSZ / height);
	const drawW = Math.round(width * scale);
	const drawH = Math.round(height * scale);
	const padX = Math.floor((IMGSZ - drawW) / 2);
	const padY = Math.floor((IMGSZ - drawH) / 2);
	const canvas = new OffscreenCanvas(IMGSZ, IMGSZ);
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) throw new Error('2D canvas unavailable');
	ctx.fillStyle = 'rgb(114,114,114)';
	ctx.fillRect(0, 0, IMGSZ, IMGSZ);
	ctx.drawImage(source, padX, padY, drawW, drawH);
	const { data } = ctx.getImageData(0, 0, IMGSZ, IMGSZ);
	const plane = IMGSZ * IMGSZ;
	const tensor = new Float32Array(3 * plane);
	for (let i = 0; i < plane; i++) {
		tensor[i] = data[i * 4]! / 255;
		tensor[i + plane] = data[i * 4 + 1]! / 255;
		tensor[i + 2 * plane] = data[i * 4 + 2]! / 255;
	}
	return { tensor, scale, padX, padY, width, height };
}

/** Run the detector and return each card's corners (TL, TR, BR, BL) in source pixels, for `rectifyCard`. */
export async function detectCards(source: ImageBitmap): Promise<Quad[]> {
	const session = await loadDetector();
	const { tensor, scale, padX, padY, width, height } = letterbox(source);

	const input = new ort.Tensor('float32', tensor, [1, 3, IMGSZ, IMGSZ]);
	const results = await session.run({ [session.inputNames[0]!]: input });
	const output = results[session.outputNames[0]!];
	if (!output) throw new Error('Detector returned no output');

	const raw = decodeOutput(output.data as Float32Array, output.dims, IMGSZ, CONF_THRESHOLD);
	const kept = nms(raw, IOU_THRESHOLD).slice(0, MAX_DETECTIONS);

	return kept.map((d) => {
		const inSource: RawDetection = {
			cx: (d.cx - padX) / scale,
			cy: (d.cy - padY) / scale,
			w: d.w / scale,
			h: d.h / scale,
			angle: d.angle,
			conf: d.conf,
		};
		return boxCorners(normalizePortrait(inSource)).map(([x, y]) => [
			Math.min(width, Math.max(0, x)),
			Math.min(height, Math.max(0, y)),
		]) as Quad;
	});
}
