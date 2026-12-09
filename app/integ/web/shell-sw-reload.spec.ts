import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, assertGridMatchesLibrary, expect, ready, test } from '../harness/web.ts';

/** The worker active, this page taken over by it, and the app loaded once under it (its files cached). */
async function underTheWorker(page: Page) {
	await page.evaluate(() => navigator.serviceWorker.ready);
	await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
	await page.reload();
	await ready(page);
	// The worker stores the script and the stylesheet as it fetches them for the page.
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const scripts = await caches.match((document.querySelector('script[src]') as HTMLScriptElement).src);
				const styles = await caches.match(
					(document.querySelector('link[rel=stylesheet]') as HTMLLinkElement).href,
				);
				return scripts !== undefined && styles !== undefined;
			}),
		)
		.toBe(true);
}

/** The cached copies of the shell, its script and its stylesheet, each with a harmless mark of its own. */
const markCached = (page: Page) =>
	page.evaluate(async () => {
		const marks: [RegExp, (t: string) => string][] = [
			[/^\/$/, (t) => t.replace('<head>', '<head><!-- stale -->')],
			[/^\/assets\/index-.*\.js$/, (t) => `${t}\n;window.stale = true;`],
			[/^\/assets\/index-.*\.css$/, (t) => `${t}\n:root { --stale: 1; }`],
		];
		const marked: string[] = [];
		for (const name of await caches.keys()) {
			const cache = await caches.open(name);
			for (const req of await cache.keys()) {
				const path = new URL(req.url).pathname;
				const mark = marks.find(([pattern]) => pattern.test(path))?.[1];
				const res = mark && (await cache.match(req));
				if (!res) continue;
				await cache.put(req, new Response(mark(await res.text()), { headers: res.headers }));
				marked.push(path);
			}
		}
		return marked.sort();
	});

/** Which of the three cached copies still carry their mark. */
const stillMarked = (page: Page) =>
	page.evaluate(async () => {
		const out: string[] = [];
		for (const name of await caches.keys()) {
			const cache = await caches.open(name);
			for (const req of await cache.keys()) {
				const text = await (await cache.match(req))!.text();
				if (/<!-- stale -->|window\.stale = true|--stale: 1/.test(text)) out.push(new URL(req.url).pathname);
			}
		}
		return out;
	});

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.sw.second-load at ${vp}: under the worker a reload is served the cached shell, script and stylesheet, which the worker then fetches again and stores; /api/library goes to the network and is not cached`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const page = await open(server, vp, { origin: 'local' });
		await underTheWorker(page);
		expect(await markCached(page), 'the three files in the cache').toHaveLength(3);
		const byWorker: string[] = [];
		page.context().on('request', (r) => {
			if (r.serviceWorker()) byWorker.push(new URL(r.url()).pathname);
		});
		const library = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/library');

		await page.reload();
		await ready(page);

		expect(
			await page.evaluate(() => ({
				shell: document.head.innerHTML.includes('<!-- stale -->'),
				script: (window as unknown as { stale?: boolean }).stale === true,
				stylesheet: getComputedStyle(document.documentElement).getPropertyValue('--stale').trim() === '1',
			})),
			'each from the cache',
		).toEqual({ shell: true, script: true, stylesheet: true });
		await expect.poll(() => stillMarked(page), 'then refreshed in the background').toEqual([]);
		expect(
			byWorker.filter((p) => p === '/' || /^\/assets\/index-.*\.(js|css)$/.test(p)),
			'fetched again by the worker',
		).toHaveLength(3);
		const answer = await library;
		expect([answer.status(), answer.fromServiceWorker()], '/api/library from the network').toEqual([
			200,
			false,
		]);
		expect(byWorker.filter((p) => p.startsWith('/api/'))).toEqual([]);
		expect(await page.evaluate(async () => (await caches.match('/api/library')) === undefined)).toBe(true);
	});

	test(`2b.sw.reload-server-back at ${vp}: once the server can be reached again after an outage, a reload under the worker shows the app: the cached shell, /api/library from the network, the library in the grid`, async ({
		server,
		open,
	}) => {
		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n2,Inferno Titan,m11,146\n',
		);
		const page = await open(server, vp, { origin: 'local' });
		await underTheWorker(page);
		// The server out of reach, as the browser and its worker see a stopped server: no connection.
		await page.context().setOffline(true);
		const asked = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/library');
		await page.reload({ waitUntil: 'commit' });
		// The outage's load of the library is over, whatever came of it.
		await (await asked).response();

		await page.context().setOffline(false);
		const shell = page.waitForResponse((r) => new URL(r.url()).pathname === '/');
		const library = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/library');
		await page.reload();
		await ready(page);

		expect((await shell).fromServiceWorker(), 'the shell from the worker').toBe(true);
		const answer = await library;
		expect([answer.status(), answer.fromServiceWorker()], '/api/library from the network').toEqual([
			200,
			false,
		]);
		await expect(page.locator('main .grid > button')).toHaveCount(2);
		await assertGridMatchesLibrary(page, server);
	});
}
