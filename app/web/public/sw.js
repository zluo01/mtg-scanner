/**
 * Service worker for MTG Scanner.
 *
 * Buckets:
 *   app    - the SPA shell + hashed assets: stale-while-revalidate
 *   never  - /api/* and /scans/* always go to the network
 *
 * The detector's model and runtime were kept in a second bucket while the browser found the cards; the
 * server finds them now, and `activate` deletes that bucket with every other cache not named here.
 */

/// <reference lib="webworker" />
const sw = /** @type {ServiceWorkerGlobalScope} */ (self);

const APP_CACHE = 'mtg-scanner-app-v2';
const PRECACHE = ['/', '/manifest.webmanifest'];

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(APP_CACHE);
			await cache.addAll(PRECACHE).catch(() => {});
			await sw.skipWaiting();
		})(),
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			await Promise.all((await caches.keys()).filter((k) => k !== APP_CACHE).map((k) => caches.delete(k)));
			await sw.clients.claim();
		})(),
	);
});

/** Whether a request is the app's to keep: its own origin, and not `/api/*` or `/scans/*`. @param {URL} url */
function kept(url) {
	if (url.origin !== sw.location.origin) return false;
	return !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/scans/');
}

sw.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	if (!kept(new URL(req.url))) return;

	event.respondWith(
		(async () => {
			const cache = await caches.open(APP_CACHE);
			// Navigations all resolve to the SPA shell.
			const key = req.mode === 'navigate' ? '/' : req;
			const cached = await cache.match(key);
			const network = fetch(req)
				.then((res) => {
					if (res.ok) cache.put(key, res.clone());
					return res;
				})
				.catch(() => cached);
			return cached ?? network;
		})(),
	);
});
