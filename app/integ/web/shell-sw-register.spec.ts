import type { Page } from '@playwright/test';
import { addCard, importCards, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, ready, test } from '../harness/web.ts';

/** The path of every request held in any of the page's caches. */
const cached = (page: Page) =>
	page.evaluate(async () => {
		const paths: string[] = [];
		for (const name of await caches.keys()) {
			for (const r of await (await caches.open(name)).keys()) paths.push(new URL(r.url).pathname);
		}
		return paths;
	});

// Opening the app exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.sw.lan-insecure at ${vp}: at the LAN address, an insecure context, there is no service worker and no cache, nothing asks for one, and the app works without them`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const page = await open(server, vp);
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(e.message));
		const worker: string[] = [];
		page.context().on('request', (r) => {
			if (r.serviceWorker() || new URL(r.url()).pathname === '/sw.js') worker.push(r.url());
		});

		await page.reload();
		await ready(page);

		expect(
			await page.evaluate(() => ({
				secure: isSecureContext,
				worker: 'serviceWorker' in navigator,
				caches: 'caches' in window,
			})),
		).toEqual({ secure: false, worker: false, caches: false });
		expect(worker, 'no worker script asked for, no request made by a worker').toEqual([]);
		expect(errors, 'no error escapes').toEqual([]);
		await expect(page.locator('main .grid > button'), 'the library is shown').toHaveCount(1);
	});

	test(`2b.sw.register at ${vp}: at 127.0.0.1, a secure context, the worker registers for the whole app once the page has loaded and keeps the shell in its cache; on a load through the worker, nothing of /api or /scans (the scan photo too) is cached`, async ({
		server,
		open,
	}) => {
		await addCard(server, (await printing('zen', '21')).scryfall_id, { photo: 'single-zen-21.jpg' });
		// Photos preferred, so that the grid asks for /scans/ too.
		const page = await open(server, vp, { origin: 'local', storage: { 'mtg-show-user-images': 'true' } });

		const registered = await page.evaluate(async () => {
			const r = await navigator.serviceWorker.ready;
			return { scope: r.scope, script: r.active?.scriptURL };
		});
		expect(registered).toEqual({ scope: `${server.url}/`, script: `${server.url}/sw.js` });
		// The page loaded again, its worker active: this load goes through the worker. Whether the page had
		// loaded when the app asked for the registration is noted, from before the app's own scripts run.
		await page.addInitScript(() => {
			const seen = { loaded: false, registered: [] as boolean[] };
			Object.assign(window, { registration: seen });
			addEventListener('load', () => {
				seen.loaded = true;
			});
			const register = ServiceWorkerContainer.prototype.register;
			ServiceWorkerContainer.prototype.register = function (...args: Parameters<typeof register>) {
				seen.registered.push(seen.loaded);
				return register.apply(this, args);
			};
		});
		await page.reload();
		await ready(page);
		const photo = page.locator('main .grid > button img');
		await expect
			.poll(
				() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
				'the scan photo shown',
			)
			.toBe(true);
		expect(new URL((await photo.getAttribute('src'))!, page.url()).pathname, 'the scan photo').toMatch(
			/^\/scans\//,
		);
		expect(
			await page.evaluate(
				() => (window as unknown as { registration: { registered: boolean[] } }).registration.registered,
			),
			'no registration asked for before the page had loaded',
		).not.toContain(false);
		const shell = await page.evaluate(async () => {
			const r = await caches.match('/');
			return r
				? [r.status, r.headers.get('content-type'), (await r.text()).includes('<div id="root">')]
				: null;
		});
		expect(shell, 'the shell, as HTML').toEqual([200, expect.stringContaining('text/html'), true]);
		expect((await cached(page)).filter((p) => p.startsWith('/api/') || p.startsWith('/scans/'))).toEqual([]);
	});
}
