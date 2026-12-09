import type { Page, Response } from '@playwright/test';
import { addCard, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, assertGridMatchesLibrary, expect, ready, test } from '../harness/web.ts';

/** The worker active and this page taken over by it, the shell in its cache. */
async function underTheWorker(page: Page) {
	await page.evaluate(() => navigator.serviceWorker.ready);
	await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
	expect(await page.evaluate(async () => (await caches.match('/')) !== undefined)).toBe(true);
}

/** An answer as the tab got it: its status, whether the worker gave it, its body (JSON when it parses). */
async function answer(res: Response | null) {
	const text = (await res?.text()) ?? '';
	let body: unknown = text;
	try {
		body = JSON.parse(text);
	} catch {
		// not JSON: kept as text
	}
	return { status: res?.status(), byWorker: res?.fromServiceWorker(), body };
}

// A new tab exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.sw.tab-opens.unknown-path at ${vp}: under the worker, /unknown/path and /unknown.txt opened in a new tab show the app`, async ({
		server,
		open,
	}) => {
		await addCard(server, (await printing('zen', '21')).scryfall_id, { photo: 'single-zen-21.jpg' });
		const page = await open(server, vp, { origin: 'local' });
		await underTheWorker(page);

		const tab = await page.context().newPage();
		for (const path of ['/unknown/path', '/unknown.txt']) {
			await tab.goto(server.url + path);
			await ready(tab);
			await expect(tab.locator('main .grid > button'), `${path}: the library`).toHaveCount(1);
			// A tab not made by `open` is not checked at the end of the route.
			await assertGridMatchesLibrary(tab, server);
		}
	});

	test(`2b.sw.tab-opens.api-and-scans at ${vp}: under the worker, /api/health and /scans/nope.jpg opened in a new tab are answered by the server each time, never by the worker or its cache`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' });
		const page = await open(server, vp, { origin: 'local' });
		await underTheWorker(page);
		const byWorker: string[] = [];
		page.context().on('request', (r) => {
			if (r.serviceWorker()) byWorker.push(new URL(r.url()).pathname);
		});

		const tab = await page.context().newPage();
		const health = await answer(await tab.goto(`${server.url}/api/health`));
		expect(health).toMatchObject({ status: 200, byWorker: false, body: { library_size: 1 } });
		// The library changes behind it: the next answer must be the server's, not a copy kept from before.
		await addCard(server, (await printing('m11', '146')).scryfall_id);
		const again = await answer(await tab.reload());
		expect(again).toMatchObject({ status: 200, byWorker: false, body: { library_size: 2 } });

		const scan = await answer(await tab.goto(`${server.url}/scans/nope.jpg`));
		expect(scan, "the server's own refusal").toMatchObject({
			status: 404,
			byWorker: false,
			body: { status: 404 },
		});

		expect(byWorker.filter((p) => p.startsWith('/api/') || p.startsWith('/scans/'))).toEqual([]);
		const kept = await tab.evaluate(async () => {
			const paths: string[] = [];
			for (const name of await caches.keys()) {
				for (const r of await (await caches.open(name)).keys()) paths.push(new URL(r.url).pathname);
			}
			return paths.filter((p) => p.startsWith('/api/') || p.startsWith('/scans/'));
		});
		expect(kept, 'nothing of theirs cached').toEqual([]);
		await tab.close();
		// The first tab still shows the library as it was before the card added behind it: loaded again.
		await page.reload();
		await ready(page);
	});
}
