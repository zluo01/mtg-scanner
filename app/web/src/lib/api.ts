/**
 * The server API through Hono's client (`hc`), typed by the server's own routes (`AppType`, server/src/app.ts):
 * a path, a method, a query key or an answer that does not match the server's fails the type check. All paths
 * are same-origin: Vite proxies them in development, the server serves the built app in production.
 */
import type { ErrorResponse, ExportFormat, FindResponse, ImportMode, UpdateCardRequest } from '@shared/api';
import { type ClientResponse, hc } from 'hono/client';
import type { AppType } from '../../../server/src/app.ts';

const client = hc<AppType>('/').api;

export class ApiError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
	}
}

/** The server's answer, once it has answered and not refused. */
async function answered<R extends { ok: boolean; status: number; json(): Promise<unknown> }>(
	sent: Promise<R>,
): Promise<R> {
	let res: R;
	try {
		res = await sent;
	} catch {
		throw new ApiError(0, 'Network error. Is the server running?');
	}
	if (!res.ok) {
		let message = `Request failed (${res.status})`;
		try {
			const body = (await res.json()) as Partial<ErrorResponse>;
			if (typeof body.error === 'string') message = body.error;
		} catch {
			// non-JSON error body; keep the generic message
		}
		throw new ApiError(res.status, message);
	}
	return res;
}

async function request<T>(sent: Promise<ClientResponse<T, number, 'json'>>): Promise<T> {
	const res = await answered(sent);
	try {
		return await res.json();
	} catch {
		// The server always answers JSON, so this came from something in between (a proxy, a network sign-in page).
		throw new ApiError(res.status, 'Unexpected reply from the server');
	}
}

/** A body the client does not type (a photo, a JSON patch, a CSV file), sent with its own type. */
const raw = (body: BodyInit, type: string) => ({ headers: { 'content-type': type }, init: { body } });
/** A card's address: `hc` puts a path parameter in the path as it is given (Hono, RPC guide, "Include slashes"). */
const card = (cardId: string) => ({ param: { id: encodeURIComponent(cardId) } });

export const api = {
	library: () => request(client.library.$get()),

	/**
	 * The card found in a photo the page has shrunk: how many cards it holds, and the card cut out of it when it
	 * holds one (the server answers with the cut-out's JPEG itself). Stores nothing.
	 */
	async find(photo: Blob): Promise<{ found: number; jpeg: Blob | null }> {
		const res = await answered(client.find.$post({}, raw(photo, photo.type || 'image/jpeg')));
		if (res.headers.get('content-type') === 'image/jpeg') return { found: 1, jpeg: await res.blob() };
		try {
			return { found: ((await res.json()) as FindResponse).found, jpeg: null };
		} catch {
			throw new ApiError(res.status, 'Unexpected reply from the server');
		}
	},

	/** What the index makes of a rectified card photo. Stores nothing. */
	identify: (image: Blob) => request(client.identify.$post({}, raw(image, image.type || 'image/jpeg'))),

	/** Add the scanned card as confirmed, with its photo. */
	addScan: (cardId: string, image: Blob, printing: { scryfall_id: string; foil: boolean }) =>
		request(
			client.cards.$post(
				{ query: { card_id: cardId, scryfall_id: printing.scryfall_id, foil: printing.foil ? '1' : '0' } },
				raw(image, image.type || 'image/jpeg'),
			),
		),

	update: (cardId: string, patch: UpdateCardRequest) =>
		request(client.cards[':id'].$put(card(cardId), raw(JSON.stringify(patch), 'application/json'))),

	remove: (cardId: string) => request(client.cards[':id'].$delete(card(cardId))),

	search: (query: string, signal?: AbortSignal) =>
		request(client.search.$get({ query: { q: query } }, { init: { signal } })),

	/** Upload a Moxfield collection CSV. */
	importCsv: (file: Blob, mode: ImportMode) =>
		request(client.import.$post({ query: { mode } }, raw(file, 'text/csv'))),

	exportUrl: (format: ExportFormat = 'full') =>
		format === 'full' ? client.export.$path() : client.export.$path({ query: { format } }),
};

export function errorMessage(err: unknown): string {
	if (err instanceof Error) return err.message;
	return 'Something went wrong';
}

/**
 * The server answered "not found". For a change or a delete of one card, the card is gone (Phase 6,
 * decision 29). Told by the status, never by the message's words.
 */
export function isNotFound(err: unknown): boolean {
	return err instanceof ApiError && err.status === 404;
}
