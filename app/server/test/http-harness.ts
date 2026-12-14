/**
 * The Hono app wired to in-memory stores and a temp directory, called
 * in-process with `app.request`. Shared by app.test.ts and the
 * http-*.test.ts files; not a test file itself.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type AppDeps, createApp } from '../src/app.ts';
import { NameSearch } from '../src/search.ts';
import { CUT_OUT, FAKE_JPEG, fixedFinder, fixedIdentifier, meta, stores } from './helpers.ts';

/** What `GET /` serves. */
export const SHELL = '<!doctype html><title>shell</title>';

/**
 * `overrides` replace what `createApp` is given; the finder finds one card in any photo, `CUT_OUT`. Files on
 * disk, beside the served directories: `models/card-detector.onnx` (`onnx-bytes`) and `cards.db`
 * (`secret-db-bytes`), which must never be served; and a web dist with `index.html` (`SHELL`),
 * `assets/app-abc123.js`, `sw.js` (`sw-bytes`) and `icons/icon-192.png`, a folder without an index of its own.
 */
export async function harness(overrides: Partial<AppDeps> = {}) {
	const s = await stores();
	const webDist = path.join(s.dir, 'dist');
	await mkdir(path.join(s.dir, 'models'), { recursive: true });
	await mkdir(path.join(webDist, 'assets'), { recursive: true });
	await mkdir(path.join(webDist, 'icons'), { recursive: true });
	await writeFile(path.join(s.dir, 'models', 'card-detector.onnx'), 'onnx-bytes');
	await writeFile(path.join(s.dir, 'cards.db'), 'secret-db-bytes');
	await writeFile(path.join(webDist, 'index.html'), SHELL);
	await writeFile(path.join(webDist, 'assets', 'app-abc123.js'), 'console.log(1)');
	await writeFile(path.join(webDist, 'sw.js'), 'sw-bytes');
	await writeFile(path.join(webDist, 'icons', 'icon-192.png'), 'png-bytes');
	const app = createApp({
		cards: s.cards,
		images: s.images,
		identifier: fixedIdentifier([{ card: meta(), similarity: 0.95 }]),
		finder: fixedFinder({ found: 1, jpeg: CUT_OUT }),
		search: new NameSearch([
			meta(),
			meta({ scryfall_id: 'sf-chain', name: 'Chain Lightning', set_code: 'leg', collector_number: '1' }),
		]),
		catalog: s.catalog,
		webDist,
		log: null,
		...overrides,
	});
	const image = (url: string, body: RequestInit['body'] = FAKE_JPEG, type = 'image/jpeg') =>
		app.request(url, { method: 'POST', body, headers: { 'content-type': type } });
	const find = (body?: RequestInit['body'], type?: string) => image('/api/find', body, type);
	const identify = (body?: RequestInit['body'], type?: string) => image('/api/identify', body, type);
	/** Add a scanned Lightning Bolt, or the printing given. */
	const add = (id: string, foil = false, scryfallId = 'sf-bolt', body?: RequestInit['body'], type?: string) =>
		image(`/api/cards?card_id=${id}&scryfall_id=${scryfallId}&foil=${foil ? 1 : 0}`, body, type);
	const json = (method: string, url: string, body: unknown) =>
		app.request(url, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
	return { app, image, find, identify, add, json, ...s };
}
