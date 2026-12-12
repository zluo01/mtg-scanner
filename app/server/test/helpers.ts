import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CardStore } from '../src/db.ts';
import type { CardIdentifier, ScoredCard } from '../src/identify.ts';
import { ImageStore } from '../src/images.ts';
import { Library } from '../src/library.ts';
import { CardCatalog, type CardMetadata } from '../src/metadata.ts';

export async function tempDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
	const dir = await mkdtemp(path.join(os.tmpdir(), 'mtg-test-'));
	return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export function meta(overrides: Partial<CardMetadata> = {}): CardMetadata {
	return {
		scryfall_id: 'sf-bolt',
		name: 'Lightning Bolt',
		set_code: 'm11',
		collector_number: '146',
		artist: 'Christopher Rush',
		type_line: 'Instant',
		rarity: 'common',
		set_name: 'Magic 2011',
		colors: 'R',
		mana_value: 1,
		released_at: '2010-07-16',
		lang: 'en',
		filename: null,
		...overrides,
	};
}

/** Identifier that returns a fixed hit list regardless of the image. */
export function fixedIdentifier(hits: ScoredCard[]): CardIdentifier {
	return {
		indexed: hits.length,
		async identify(_image, k) {
			return hits.slice(0, k);
		},
	};
}

export interface Stores {
	cards: CardStore;
	images: ImageStore;
	library: Library;
	catalog: CardCatalog;
	dir: string;
	cleanup: () => Promise<void>;
}

/** In-memory SQLite, a temp scans dir, and a catalog of the given printings. */
export async function stores(printings: CardMetadata[] = [meta()]): Promise<Stores> {
	const { dir, cleanup } = await tempDir();
	const cards = CardStore.open(':memory:');
	const images = new ImageStore(path.join(dir, 'scans'));
	return {
		cards,
		images,
		library: new Library(cards, images),
		catalog: new CardCatalog(printings),
		dir,
		cleanup: async () => {
			cards.close();
			await cleanup();
		},
	};
}

/**
 * Write a database file as it was before the rules: the same columns, no index and no trigger.
 * Each row is a card id and its printing; `null` is an "unidentified" card of that time.
 */
export function oldDatabase(file: string, rows: [cardId: string, scryfallId: string | null][]): void {
	const db = new DatabaseSync(file);
	db.exec(`CREATE TABLE cards (
		card_id TEXT PRIMARY KEY, scryfall_id TEXT, name TEXT NOT NULL, set_code TEXT, collector_number TEXT,
		foil INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1,
		created_at TEXT NOT NULL, updated_at TEXT NOT NULL
	)`);
	const insert = db.prepare(
		`INSERT INTO cards VALUES (?, ?, 'Old card', NULL, NULL, 0, 1, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
	);
	for (const [cardId, scryfallId] of rows) insert.run(cardId, scryfallId);
	db.close();
}

/** Smallest valid JPEG-ish payload; the fake identifier never decodes it. */
export const FAKE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

/**
 * Where onnxruntime keeps its telemetry (a device id and the events waiting to be sent) when it is on, under
 * the cache folder (`XDG_CACHE_HOME`, else `~/.cache`).
 */
export const RUNTIME_TELEMETRY = path.join('Microsoft', 'DeveloperTools', '.onnxruntime');

/** A protocol-buffer field: a whole number, or bytes (text, or a message of fields). */
function field(number: number, value: number | string | number[]): number[] {
	const varint = (n: number) => {
		const out: number[] = [];
		for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
		return [...out, n];
	};
	if (typeof value === 'number') return [...varint(number * 8), ...varint(value)];
	const bytes = typeof value === 'string' ? [...Buffer.from(value)] : value;
	return [...varint(number * 8 + 2), ...varint(bytes.length), ...bytes];
}

/**
 * A model with the encoder's input and output (`pixel_values` [1, 3, 384, 384] in, `output_embedding`
 * [1, 768] out), in ONNX's own format: the messages and field numbers of onnx.proto. Each of its 768 values
 * is the mean of a 24 x 24 block of one colour plane, so a photo of one colour comes out as its three planes'
 * values.
 */
export function model(): Uint8Array {
	// ValueInfoProto: a name, and a TypeProto of a tensor of floats (elem_type 1) of these dimensions.
	const floats = (name: string, dims: number[]) => {
		const shape = dims.flatMap((d) => field(1, field(1, d)));
		const tensor = [...field(1, 1), ...field(2, shape)];
		return [...field(1, name), ...field(2, field(1, tensor))];
	};
	// AttributeProto: a name and a list of whole numbers (type 7, INTS).
	const ints = (name: string, values: number[]) => [
		...field(1, name),
		...values.flatMap((v) => field(8, v)),
		...field(20, 7),
	];
	// NodeProto: input, output, op_type and attributes.
	const pool = [
		...field(1, 'pixel_values'),
		...field(2, 'blocks'),
		...field(4, 'AveragePool'),
		...field(5, ints('kernel_shape', [24, 24])),
		...field(5, ints('strides', [24, 24])),
	];
	const flatten = [...field(1, 'blocks'), ...field(2, 'output_embedding'), ...field(4, 'Flatten')];
	// GraphProto: the two nodes, a name, the input and the output.
	const graph = [
		...field(1, pool),
		...field(1, flatten),
		...field(2, 'blocks'),
		...field(11, floats('pixel_values', [1, 3, 384, 384])),
		...field(12, floats('output_embedding', [1, 768])),
	];
	// ModelProto: IR version 8, the standard operators of opset 13, the graph.
	return Uint8Array.from([
		...field(1, 8),
		...field(8, [...field(1, ''), ...field(2, 13)]),
		...field(7, graph),
	]);
}
