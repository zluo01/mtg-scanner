/**
 * SigLIP2 image embedding via ONNX Runtime.
 *
 * Preprocessing mirrors the Python training pipeline
 * (`training/models/card_embedding_model.py`): RGB, resize to 384x384 with a
 * bicubic filter, scale to [0, 1], then normalise with mean 0.5 / std 0.5,
 * which is the same as `pixel / 127.5 - 1`. The exported graph
 * (`training/scripts/export_siglip2_onnx.py`) L2-normalises its output.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import sharp from 'sharp';
import { badRequest } from './errors.ts';

export const INPUT_SIZE = 384;
export const EMBEDDING_DIM = 768;
const INPUT_NAME = 'pixel_values';
const OUTPUT_NAME = 'output_embedding';

export interface EmbedOptions {
	/** Rotate the image 180 degrees before embedding. */
	rotate180?: boolean;
}

export interface Embedder {
	readonly dim: number;
	embed(image: Uint8Array, options?: EmbedOptions): Promise<Float32Array>;
}

/** Decode + resize + normalise into a `[1, 3, 384, 384]` CHW float tensor. */
export async function preprocess(image: Uint8Array, options: EmbedOptions = {}): Promise<Float32Array> {
	let pipeline = sharp(image, { failOn: 'error' });
	if (options.rotate180) pipeline = pipeline.rotate(180);
	const { data, info } = await pipeline
		.resize(INPUT_SIZE, INPUT_SIZE, { fit: 'fill', kernel: 'cubic' })
		.removeAlpha()
		.toColourspace('srgb')
		.raw()
		.toBuffer({ resolveWithObject: true })
		.catch(() => {
			// Bytes sharp cannot decode are the sender's mistake, not a server fault.
			throw badRequest('The image could not be read');
		});
	if (info.channels !== 3 || info.width !== INPUT_SIZE || info.height !== INPUT_SIZE) {
		throw new Error(`Unexpected preprocessed shape ${info.width}x${info.height}x${info.channels}`);
	}
	const plane = INPUT_SIZE * INPUT_SIZE;
	const out = new Float32Array(3 * plane);
	for (let i = 0; i < plane; i++) {
		const p = i * 3;
		out[i] = data[p]! / 127.5 - 1;
		out[i + plane] = data[p + 1]! / 127.5 - 1;
		out[i + 2 * plane] = data[p + 2]! / 127.5 - 1;
	}
	return out;
}

export function l2Normalize(v: Float32Array): Float32Array {
	let sum = 0;
	for (let i = 0; i < v.length; i++) sum += v[i]! * v[i]!;
	const norm = Math.sqrt(sum);
	if (norm > 0 && Math.abs(norm - 1) > 1e-4) {
		for (let i = 0; i < v.length; i++) v[i] = v[i]! / norm;
	}
	return v;
}

/**
 * The threads of a pass from a `/proc/cpuinfo` listing: one per physical core, its distinct pairs of `physical
 * id` and `core id` (Node counts only logical CPUs), and no more than the whole CPUs of `limit`, the CPUs the
 * process may use (`cpuLimit`): in a container the listing is still the machine's, and with a thread per core
 * of the machine inside a limit of 4 CPUs the kernel stops the container for most of every period (Phase 5,
 * Experiment 13). None given where the listing names no core and there is no limit.
 */
export function coreThreads(cpuinfo: string, limit = Infinity): { intraOpNumThreads?: number } {
	const cores = new Set<string>();
	for (const processor of cpuinfo.split(/\n\s*\n/)) {
		const core = /^core id\s*:\s*(\d+)/m.exec(processor)?.[1];
		if (core !== undefined) cores.add(`${/^physical id\s*:\s*(\d+)/m.exec(processor)?.[1]}:${core}`);
	}
	const threads = Math.min(cores.size || Infinity, Math.max(1, Math.floor(limit)));
	return Number.isFinite(threads) ? { intraOpNumThreads: threads } : {};
}

/** The system's listing of its processors, or nothing where there is none to read. */
export function readCpuinfo(file = '/proc/cpuinfo'): string {
	try {
		return readFileSync(file, 'utf8');
	} catch {
		return '';
	}
}

/**
 * The CPUs a control group may use, from its `cpu.max` (cgroup v2: the time it may run in each period, then
 * the period; "max" for no limit): what `docker run --cpus` and Compose's `cpus` set. Infinity where there is
 * no limit or nothing to read.
 */
export function cpuLimit(cpuMax: string): number {
	const [quota, period] = cpuMax.trim().split(/\s+/).map(Number);
	return quota! > 0 && period! > 0 ? quota! / period! : Infinity;
}

/** The `cpu.max` of this process's own control group, or nothing where there is none to read. */
export function readCpuMax(cgroup = '/proc/self/cgroup', root = '/sys/fs/cgroup'): string {
	try {
		const own = /^0::(.*)$/m.exec(readFileSync(cgroup, 'utf8'))?.[1] ?? '';
		return readFileSync(path.join(root, own, 'cpu.max'), 'utf8');
	} catch {
		return '';
	}
}

/** The threads of a session's pass on this machine, within this container's limit. */
export const sessionThreads = () => coreThreads(readCpuinfo(), cpuLimit(readCpuMax()));

export async function createEmbedder(modelPath: string): Promise<Embedder> {
	// Stops onnxruntime's telemetry for a session a main thread makes (make parity), not via startScanWorker.
	process.env.ORT_DISABLE_TELEMETRY = '1';
	// One thread per physical core, the runtime's default count, but given: by default the runtime pins its
	// threads, one to each core but the first, which it leaves to the calling thread, and the scan worker's
	// thread is often put on a pinned core, where a pass takes about 30% longer. Given a count, it pins none
	// (Phase 5, Experiment 10). Where the cores cannot be read, the runtime's default. In a container with a
	// limit on its CPUs, no more threads than the limit (`coreThreads`).
	const session = await InferenceSession.create(modelPath, {
		executionProviders: ['cpu'],
		graphOptimizationLevel: 'all',
		...sessionThreads(),
	});
	if (!session.inputNames.includes(INPUT_NAME) || !session.outputNames.includes(OUTPUT_NAME)) {
		throw new Error(
			`Unexpected ONNX graph: inputs=${session.inputNames.join(',')} outputs=${session.outputNames.join(',')}`,
		);
	}

	return {
		dim: EMBEDDING_DIM,
		async embed(image, embedOptions) {
			const chw = await preprocess(image, embedOptions);
			const input = new Tensor('float32', chw, [1, 3, INPUT_SIZE, INPUT_SIZE]);
			const outputs = await session.run({ [INPUT_NAME]: input });
			const out = outputs[OUTPUT_NAME];
			if (!out) throw new Error(`Model returned no ${OUTPUT_NAME}`);
			const data = out.data as Float32Array;
			if (data.length !== EMBEDDING_DIM) {
				throw new Error(`Expected ${EMBEDDING_DIM}-dim embedding, got ${data.length}`);
			}
			return l2Normalize(Float32Array.from(data));
		},
	};
}
