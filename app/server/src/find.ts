/**
 * Find the card in a photo and cut it out (Phase 5, Experiment 12). The page sends the photo shrunk to 2048 px
 * on its longest side, as a JPEG; here it is decoded (sharp), letterboxed into the detector's 640 square, and
 * the detector (`card-detector.onnx`, a YOLO26n-OBB) is run with onnxruntime-node. Its boxes are decoded
 * (`yolo-decode.ts`); when there is exactly one, the card is straightened to 488x680 (`rectify.ts`) and encoded
 * as a JPEG, the cut-out the page then shows, sends to be identified and, on Add, to be stored. One photo is one
 * card (Phase 6, decision 30): of a photo with none or several, only how many is answered.
 *
 * All of it runs in the find worker, a worker thread (`find-worker.ts`), beside the scan worker that identifies:
 * a run of the detector holds the thread it is called on, so it has a thread of its own; one photo is found
 * while another is identified, and the server's own thread only hands the photo over. The worker takes the
 * photos one at a time, in the order they arrive.
 */
import { Worker } from 'node:worker_threads';
import { HTTPException } from 'hono/http-exception';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import sharp from 'sharp';
import { sessionThreads } from './embedder.ts';
import { badRequest, fromWorkerFailure, type WorkerFailure } from './errors.ts';
import { CARD_HEIGHT, CARD_WIDTH, type Pixels, type Quad, rectifyCard } from './rectify.ts';
import { boxCorners, decodeOutput, nms, normalizePortrait } from './yolo-decode.ts';

/** The detector's input: a square of this side. */
const IMGSZ = 640;
/** The names of the detector's input and output, as its export (`export_yolo_onnx.py`) gives them. */
const INPUT_NAME = 'images';
const OUTPUT_NAME = 'output0';
/** Minimum confidence to keep, IoU above which overlapping boxes are merged, and the cap on boxes. */
const CONF_THRESHOLD = 0.35;
const IOU_THRESHOLD = 0.5;
const MAX_DETECTIONS = 12;
/** The grey of the letterbox's border, as the detector was trained with it. */
const PAD = 114;
/** The cut-out's JPEG quality, as the browser encoded it (0.9) before the card was found here. */
const CUT_QUALITY = 90;

/** How many cards a photo holds, and the cut-out's JPEG when it holds one. */
export interface Found {
	found: number;
	jpeg: Uint8Array | null;
}

/** Finds the card in a photo. */
export interface CardFinder {
	find(photo: Uint8Array): Promise<Found>;
}

/** The detector's run on a letterboxed photo, `[1, 3, 640, 640]` in `[0, 1]`: its output and dimensions. */
export type Detect = (input: Float32Array) => Promise<{ data: Float32Array; dims: readonly number[] }>;

/** The photo's pixels: RGB, its alpha dropped. */
async function decode(photo: Uint8Array): Promise<Pixels> {
	const { data, info } = await sharp(photo, { failOn: 'error' })
		.removeAlpha()
		.toColourspace('srgb')
		.raw()
		.toBuffer({ resolveWithObject: true })
		.catch(() => {
			// Bytes sharp cannot decode are the sender's mistake, not a server fault.
			throw badRequest('The image could not be read');
		});
	return { data, width: info.width, height: info.height };
}

/** The photo scaled to fit the grey square and centred in it, as the detector's planes, and how it was placed. */
async function letterbox({ data, width, height }: Pixels) {
	const scale = Math.min(IMGSZ / width, IMGSZ / height);
	const drawW = Math.round(width * scale);
	const drawH = Math.round(height * scale);
	const padX = Math.floor((IMGSZ - drawW) / 2);
	const padY = Math.floor((IMGSZ - drawH) / 2);
	const square = await sharp(data, { raw: { width, height, channels: 3 } })
		.resize(drawW, drawH, { fit: 'fill' })
		.extend({
			top: padY,
			bottom: IMGSZ - drawH - padY,
			left: padX,
			right: IMGSZ - drawW - padX,
			background: { r: PAD, g: PAD, b: PAD },
		})
		.raw()
		.toBuffer();
	const plane = IMGSZ * IMGSZ;
	const input = new Float32Array(3 * plane);
	for (let i = 0; i < plane; i++) {
		input[i] = square[i * 3]! / 255;
		input[i + plane] = square[i * 3 + 1]! / 255;
		input[i + 2 * plane] = square[i * 3 + 2]! / 255;
	}
	return { input, scale, padX, padY };
}

/** How many cards the photo holds, and the card cut out of it when it holds exactly one. */
export async function findCard(photo: Uint8Array, detect: Detect): Promise<Found> {
	const pixels = await decode(photo);
	const { input, scale, padX, padY } = await letterbox(pixels);
	const output = await detect(input);
	const raw = decodeOutput(output.data, output.dims, IMGSZ, CONF_THRESHOLD);
	const cards = nms(raw, IOU_THRESHOLD).slice(0, MAX_DETECTIONS);
	if (cards.length !== 1) return { found: cards.length, jpeg: null };
	// The box in the photo's pixels, its corners TL, TR, BR, BL kept within the photo.
	const d = cards[0]!;
	const inPhoto = {
		...d,
		cx: (d.cx - padX) / scale,
		cy: (d.cy - padY) / scale,
		w: d.w / scale,
		h: d.h / scale,
	};
	const corners = boxCorners(normalizePortrait(inPhoto)).map(([x, y]) => [
		Math.min(pixels.width, Math.max(0, x)),
		Math.min(pixels.height, Math.max(0, y)),
	]) as Quad;
	const card = rectifyCard(pixels, corners);
	const jpeg = await sharp(card, { raw: { width: CARD_WIDTH, height: CARD_HEIGHT, channels: 3 } })
		.jpeg({ quality: CUT_QUALITY })
		.toBuffer();
	return { found: 1, jpeg };
}

/** The detector's session, loaded once. */
export async function createDetector(modelPath: string): Promise<Detect> {
	// One thread per physical core and no more than the container's limit, given, as the encoder's session has
	// it (`sessionThreads`, embedder.ts), so that the runtime pins none; its CPU memory arena off, so that the
	// memory of the largest run is not kept for the next: about 90 MiB less after a batch, for a find about 3 ms
	// longer (Experiment 12).
	const session = await InferenceSession.create(modelPath, {
		executionProviders: ['cpu'],
		graphOptimizationLevel: 'all',
		enableCpuMemArena: false,
		...sessionThreads(),
	});
	// Another model in the detector's place (the encoder, say) is refused at the start, as the encoder's session
	// refuses one in its place, rather than failing every find.
	if (!session.inputNames.includes(INPUT_NAME) || !session.outputNames.includes(OUTPUT_NAME)) {
		throw new Error(
			`Unexpected ONNX graph: inputs=${session.inputNames.join(',')} outputs=${session.outputNames.join(',')}`,
		);
	}
	return async (input) => {
		const outputs = await session.run({ [INPUT_NAME]: new Tensor('float32', input, [1, 3, IMGSZ, IMGSZ]) });
		const output = outputs[OUTPUT_NAME];
		if (!output) throw new Error('Detector returned no output');
		return { data: output.data as Float32Array, dims: output.dims };
	};
}

/** What the find worker is started with (`workerData`). */
export interface FindWorkerData {
	modelPath: string;
}

/** A message to the find worker: a photo, by its number; or the order to end once the work under way is done. */
export type FindWorkerOrder = { id: number; photo: Uint8Array } | { end: true };

/** A message from the find worker: it has loaded the detector, or the answer to a photo, by its number. */
export type FindWorkerReply =
	| { loaded: true }
	| ({ id: number } & Found)
	| { id: number; failed: WorkerFailure };

export interface FindWorker extends CardFinder {
	/**
	 * End the worker thread once the photos it has been given are done (each is answered); resolves when it has
	 * ended. A photo given to it once it is told to end is refused: 503 "The server is stopping".
	 */
	close(): Promise<void>;
}

/**
 * Start the find worker (`find-worker.ts`), which loads the detector, and resolve once it is ready; reject with
 * its failure to load, once it has ended. If the worker stops later by itself, it fails every photo in its
 * hands and every photo given to it after, and `stopped` is called with why, as `startScanWorker` does.
 */
export async function startFindWorker(
	modelPath: string,
	{ stopped }: { stopped?: (why: Error) => void } = {},
): Promise<FindWorker> {
	// Stops onnxruntime's telemetry upload; set on the main thread, as a worker's setting never reaches it.
	process.env.ORT_DISABLE_TELEMETRY = '1';
	const data: FindWorkerData = { modelPath };
	const worker = new Worker(new URL('./find-worker.ts', import.meta.url), { workerData: data });
	/** The photos given and not yet answered, by their number. */
	const waiting = new Map<number, { answered: (found: Found) => void; failed: (err: Error) => void }>();
	let asked = 0;
	let gone: Error | null = null;
	let ready = false;
	let closing = false;
	let ended!: () => void;
	const exited = new Promise<void>((resolve) => {
		ended = resolve;
	});

	const loaded = new Promise<void>((resolve, reject) => {
		worker.on('message', (reply: FindWorkerReply) => {
			if ('loaded' in reply) {
				ready = true;
				return resolve();
			}
			// Node posts on this port too: under `node --watch` (make dev), the files the worker imports.
			if (!('id' in reply)) return;
			const photo = waiting.get(reply.id);
			waiting.delete(reply.id);
			if ('failed' in reply) photo?.failed(fromWorkerFailure(reply.failed));
			else photo?.answered({ found: reply.found, jpeg: reply.jpeg });
		});
		// An exception the worker did not catch, such as a model it cannot load; 'exit' follows.
		worker.on('error', (err) => {
			gone ??= err as Error;
		});
		worker.on('exit', (code) => {
			gone ??= new Error(
				closing ? 'The find worker was closed' : `The find worker stopped (exit code ${code})`,
			);
			for (const photo of waiting.values()) photo.failed(gone);
			waiting.clear();
			ended();
			if (!ready) reject(gone);
			else if (!closing) stopped?.(gone);
		});
	});

	const find = (photo: Uint8Array) =>
		new Promise<Found>((answered, failed) => {
			// Told to end, the worker takes no more photos: the server is stopping.
			if (closing) return failed(new HTTPException(503, { message: 'The server is stopping' }));
			if (gone) return failed(gone);
			const id = ++asked;
			waiting.set(id, { answered, failed });
			// The photo's bytes are copied to the worker, and the caller's are left as they were.
			const order: FindWorkerOrder = { id, photo };
			worker.postMessage(order);
		});

	// Told to end, not terminated: a thread ended from outside while its model loads or runs, which is native
	// code, takes the whole process down (onnxruntime-node's binding aborts).
	const close = async () => {
		closing = true;
		const order: FindWorkerOrder = { end: true };
		worker.postMessage(order);
		await exited;
	};
	try {
		await loaded;
		return { find, close };
	} catch (err) {
		await close();
		throw err;
	}
}
