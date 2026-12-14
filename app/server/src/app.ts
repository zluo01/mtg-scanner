/**
 * HTTP surface. Everything the browser talks to lives here:
 *
 *   /api/*     JSON API (see shared/api.ts for the contract)
 *   /scans/*   user scan photos from DATA_DIR/scans
 *   /*         the built frontend (single-page app)
 *
 * Business logic stays in the modules this file wires together, so it can be
 * tested without HTTP and reused by another host (e.g. a Lambda adapter).
 */
import { serveStatic } from '@hono/node-server/serve-static';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { validator } from 'hono/validator';
import type {
	AddCardResponse,
	CardEntry,
	CardResponse,
	DeleteResponse,
	ErrorResponse,
	ExportFormat,
	FindResponse,
	HealthResponse,
	IdentifyResponse,
	ImportMode,
	ImportResponse,
	LibraryResponse,
	SearchResponse,
	UpdateCardRequest,
} from '../../shared/api.ts';
import { libraryToCsv, libraryToMoxfieldCsv } from './csv.ts';
import type { CardStore, StoredCard } from './db.ts';
import { badRequest, notFound } from './errors.ts';
import type { CardFinder } from './find.ts';
import type { CardIdentifier } from './identify.ts';
import { assertCardId } from './ids.ts';
import type { ImageStore } from './images.ts';
import { Library } from './library.ts';
import type { CardCatalog } from './metadata.ts';
import { importMoxfield, parseMoxfieldCsv } from './moxfield.ts';
import { addScannedCard, identifyScan } from './scan.ts';
import { MIN_QUERY_LENGTH, type NameSearch } from './search.ts';

export interface AppDeps {
	cards: CardStore;
	images: ImageStore;
	identifier: CardIdentifier;
	/** Finds the card in a photo and cuts it out (the find worker). */
	finder: CardFinder;
	search: NameSearch;
	/** Index metadata; supplies the printing attributes attached to every card response. */
	catalog: CardCatalog;
	/** Built frontend directory, or `null` to run API-only. */
	webDist: string | null;
	/** Request logger; defaults to console. Pass `null` to silence. */
	log?: ((line: string) => void) | null;
}

const MAX_SCAN_BYTES = 12 * 1024 * 1024;
const MAX_JSON_BYTES = 64 * 1024;
/** A Moxfield export is ~120 bytes per row; this allows ~70K rows. */
const MAX_CSV_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

async function readJson(c: Context): Promise<Record<string, unknown>> {
	let body: unknown;
	try {
		body = await c.req.json();
	} catch {
		throw badRequest('Request body must be valid JSON');
	}
	if (!isRecord(body)) throw badRequest('Request body must be a JSON object');
	return body;
}

function optionalNullableString(
	body: Record<string, unknown>,
	key: 'set_code' | 'collector_number',
	out: UpdateCardRequest,
): void {
	if (!(key in body)) return;
	const v = body[key];
	if (v !== null && typeof v !== 'string') throw badRequest(`${key} must be a string or null`);
	out[key] = v === '' ? null : v;
}

/** Validate a `PUT /api/cards/:id` body into a typed partial update. */
export function parseUpdateRequest(body: Record<string, unknown>): UpdateCardRequest {
	const out: UpdateCardRequest = {};
	if ('scryfall_id' in body) {
		const id = body.scryfall_id;
		if (typeof id !== 'string' || id === '') throw badRequest('scryfall_id must be a non-empty string');
		out.scryfall_id = id;
	}
	optionalNullableString(body, 'set_code', out);
	optionalNullableString(body, 'collector_number', out);
	if ('name' in body) {
		const name = body.name;
		if (typeof name !== 'string' || name.trim() === '') throw badRequest('name must be a non-empty string');
		out.name = name.trim();
	}
	if ('foil' in body) {
		if (typeof body.foil !== 'boolean') throw badRequest('foil must be a boolean');
		out.foil = body.foil;
	}
	if ('count_change' in body) {
		const change = body.count_change;
		if (change !== 1 && change !== -1) throw badRequest('count_change must be 1 or -1');
		out.count_change = change;
	}
	return out;
}

/** The raw image body of a find, identify or add request (JPEG or PNG, non-empty). */
async function readImage(c: Context): Promise<Uint8Array> {
	const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
	if (!IMAGE_TYPES.has(type)) throw badRequest('Body must be image/jpeg or image/png');
	const image = await c.req.bytes();
	if (image.byteLength === 0) throw badRequest('Empty image body');
	return image;
}

const IMMUTABLE = 'public, max-age=31536000, immutable';
const NO_CACHE = 'no-cache';

/** Set `Cache-Control` on successful responses produced downstream. */
function cacheControl(value: (path: string) => string): MiddlewareHandler {
	return async (c, next) => {
		await next();
		if (c.res.ok) c.res.headers.set('Cache-Control', value(c.req.path));
	};
}

export function createApp(deps: AppDeps) {
	const { cards, images, identifier, finder, search, catalog } = deps;
	const library = new Library(cards, images);
	const log = deps.log === undefined ? (line: string) => console.log(line) : deps.log;

	/** A stored row plus the attributes of its printing and whether a photo exists. */
	const enrich = (stored: StoredCard): CardEntry => ({
		...stored,
		...catalog.attributes(stored.scryfall_id),
		has_photo: images.has(stored.card_id),
	});

	// ----------------------------------------------------------------- API
	// One chain, so that its type holds every route for the interface's client (`AppType`, web/src/lib/api.ts).
	// A query is checked by a validator that reads each key with `c.req.query(key)`, so a key sent twice counts
	// by its first value; the validator's own `value` would hold an array for it.

	const api = new Hono()
		.get('/health', (c) => {
			const body: HealthResponse = {
				ok: true,
				cards_indexed: identifier.indexed,
				library_size: cards.count(),
			};
			return c.json(body);
		})
		.get('/library', (c) => {
			const body: LibraryResponse = { cards: cards.list().map(enrich) };
			return c.json(body);
		})
		// Step one of a scan: the card found in the photo the page has shrunk, and cut out. One card: the cut-out's
		// JPEG; none or several: how many. Stores nothing.
		.post('/find', bodyLimit({ maxSize: MAX_SCAN_BYTES }), async (c) => {
			const { found, jpeg } = await finder.find(await readImage(c));
			if (jpeg) return c.body(jpeg as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'image/jpeg' });
			const body: FindResponse = { found };
			return c.json(body);
		})
		// Step two: what does the index make of the cut-out? Stores nothing.
		.post('/identify', bodyLimit({ maxSize: MAX_SCAN_BYTES }), async (c) => {
			const body: IdentifyResponse = await identifyScan(identifier, await readImage(c));
			return c.json(body);
		})
		// Step three: the user has confirmed the printing and foil; store the card with its photo.
		.post(
			'/cards',
			bodyLimit({ maxSize: MAX_SCAN_BYTES }),
			validator('query', (_, c) => {
				const card_id = assertCardId(c.req.query('card_id'));
				const scryfall_id = c.req.query('scryfall_id');
				if (!scryfall_id) throw badRequest('scryfall_id is required');
				const foil = c.req.query('foil');
				if (foil !== undefined && foil !== '0' && foil !== '1') throw badRequest('foil must be "0" or "1"');
				return { card_id, scryfall_id, foil };
			}),
			async (c) => {
				const { card_id: cardId, scryfall_id: scryfallId, foil } = c.req.valid('query');
				const image = await readImage(c);
				const added = await addScannedCard(
					{ library, catalog },
					{ cardId, scryfallId, foil: foil === '1', image },
				);
				const body: AddCardResponse = { card: enrich(added.card), merged: added.merged };
				return c.json(body, 201);
			},
		)
		.get('/cards/:id', (c) => {
			const card = cards.get(assertCardId(c.req.param('id')));
			if (!card) throw notFound('Card not found');
			const body: CardResponse = { card: enrich(card) };
			return c.json(body);
		})
		.put('/cards/:id', bodyLimit({ maxSize: MAX_JSON_BYTES }), async (c) => {
			const id = assertCardId(c.req.param('id'));
			const patch = parseUpdateRequest(await readJson(c));
			if (patch.scryfall_id && !catalog.get(patch.scryfall_id)) {
				throw badRequest(`Unknown printing ${patch.scryfall_id}`);
			}
			const body: CardResponse = { card: enrich(await library.change(id, patch)) };
			return c.json(body);
		})
		.delete('/cards/:id', async (c) => {
			const id = assertCardId(c.req.param('id'));
			if (!(await library.remove(id))) throw notFound('Card not found');
			const body: DeleteResponse = { success: true };
			return c.json(body);
		})
		.get(
			'/search',
			validator('query', (_, c) => {
				const q = (c.req.query('q') ?? '').trim();
				if (q.length < MIN_QUERY_LENGTH)
					throw badRequest(`q must be at least ${MIN_QUERY_LENGTH} characters`);
				return { q };
			}),
			(c) => {
				const body: SearchResponse = { cards: search.search(c.req.valid('query').q) };
				return c.json(body);
			},
		)
		.get(
			'/export',
			validator('query', (_, c): { format: ExportFormat } => {
				const format = c.req.query('format') ?? 'full';
				if (format !== 'full' && format !== 'moxfield')
					throw badRequest('format must be "full" or "moxfield"');
				return { format };
			}),
			(c) => {
				const { format } = c.req.valid('query');
				const date = new Date().toISOString().slice(0, 10);
				const library = cards.list().map(enrich);
				c.header('Content-Type', 'text/csv; charset=utf-8');
				if (format === 'moxfield') {
					c.header('Content-Disposition', `attachment; filename="moxfield-${date}.csv"`);
					// Moxfield names double-faced cards "Front // Back"; rows hold the front face.
					const named = library.map((card) => ({
						...card,
						name: catalog.fullName(card.scryfall_id) ?? card.name,
					}));
					return c.body(libraryToMoxfieldCsv(named));
				}
				c.header('Content-Disposition', `attachment; filename="mtg-library-${date}.csv"`);
				return c.body(libraryToCsv(library));
			},
		)
		.post(
			'/import',
			bodyLimit({ maxSize: MAX_CSV_BYTES }),
			validator('query', (_, c): { mode: ImportMode } => {
				const mode = c.req.query('mode') ?? 'set';
				if (mode !== 'set' && mode !== 'add') throw badRequest('mode must be "set" or "add"');
				return { mode };
			}),
			async (c) => {
				const text = await c.req.text();
				if (text.trim() === '') throw badRequest('Empty file');
				const rows = parseMoxfieldCsv(text);
				if (rows.length === 0) throw badRequest('No cards in the file');
				const body: ImportResponse = importMoxfield({ cards, catalog }, rows, c.req.valid('query').mode);
				log?.(
					`import: ${body.rows} rows, ${body.added} added, ${body.updated} updated, ${body.unmatched} unmatched`,
				);
				return c.json(body);
			},
		);

	const app = new Hono()
		.use('*', async (c, next) => {
			const started = performance.now();
			await next();
			const status = c.res.status;
			if (log && (c.req.path.startsWith('/api/') || status >= 400)) {
				// The path as it was sent, still percent-encoded: decoded, a line feed in it would start a line.
				const path = new URL(c.req.url).pathname;
				log(`${c.req.method} ${path} ${status} ${(performance.now() - started).toFixed(1)}ms`);
			}
		})
		.route('/api', api);

	app.onError((err, c) => {
		if (err instanceof HTTPException) {
			// bodyLimit's 413 carries no message of its own.
			const body: ErrorResponse = { error: err.message || 'Request rejected', status: err.status };
			return c.json(body, err.status);
		}
		console.error(`${c.req.method} ${new URL(c.req.url).pathname} failed:`, err);
		const body: ErrorResponse = { error: 'Internal server error', status: 500 };
		return c.json(body, 500);
	});

	app.all('/api/*', () => {
		throw notFound('No such endpoint');
	});

	// ------------------------------------------------------------- static

	app.use(
		'/scans/*',
		cacheControl(() => 'private, max-age=0, must-revalidate'),
		serveStatic({ root: images.dir, rewriteRequestPath: (p) => p.replace(/^\/scans/, '') }),
	);
	app.get('/scans/*', () => {
		throw notFound('No such scan');
	});

	if (deps.webDist) {
		const webDist = deps.webDist;
		// Vite emits hashed file names under /assets/, so those can be cached
		// forever; everything else (index.html, sw.js, manifest) revalidates.
		app.use(
			'/*',
			cacheControl((p) => (p.startsWith('/assets/') ? IMMUTABLE : NO_CACHE)),
			serveStatic({ root: webDist }),
		);
		// Single-page app: every other GET renders the shell, except paths that
		// look like files (a missing hashed asset must be a 404, not HTML).
		app.get(
			'*',
			cacheControl(() => NO_CACHE),
			async (c, next) => {
				if (/\.[a-z0-9]+$/i.test(c.req.path)) throw notFound('Not found');
				await next();
			},
			serveStatic({ root: webDist, path: 'index.html' }),
		);
	}

	return app;
}

/** The app's routes as types, for the interface's client (`hc<AppType>`, web/src/lib/api.ts). */
export type AppType = ReturnType<typeof createApp>;
