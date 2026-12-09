import type { Page } from '@playwright/test';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

/** The cached paths of the detector model and the runtime's wasm, in any of the page's caches. */
const detectorFiles = (page: Page) =>
	page.evaluate(async () => {
		const paths: string[] = [];
		for (const name of await caches.keys()) {
			for (const r of await (await caches.open(name)).keys()) {
				const path = new URL(r.url).pathname;
				if (path === '/models/card-detector.onnx' || path.endsWith('.wasm')) paths.push(path);
			}
		}
		return paths;
	});

async function openScanner(page: Page) {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	await expect(page.getByRole('dialog', { name: 'Scan cards' })).toBeVisible();
}

// Opening the scanner exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.sw.scanner-models at ${vp}: under the worker, opening the scanner caches the detector model and the wasm; opened again after a reload, both come from the cache without going to the network`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp, { origin: 'local' });
		await page.evaluate(() => navigator.serviceWorker.ready);
		await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

		await openScanner(page);
		await expect
			.poll(async () => (await detectorFiles(page)).map((p) => (p.endsWith('.wasm') ? '*.wasm' : p)).sort())
			.toEqual(['*.wasm', '/models/card-detector.onnx']);

		const byWorker: string[] = [];
		page.context().on('request', (r) => {
			if (r.serviceWorker()) byWorker.push(new URL(r.url()).pathname);
		});
		await page.reload();
		await ready(page);
		const model = page.waitForResponse((r) => new URL(r.url()).pathname === '/models/card-detector.onnx');
		const wasm = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('.wasm'));
		await openScanner(page);

		const answers = [await model, await wasm];
		expect(
			answers.map((r) => [r.status(), r.fromServiceWorker()]),
			'both answered by the worker',
		).toEqual([
			[200, true],
			[200, true],
		]);
		expect(
			byWorker.filter((p) => p === '/models/card-detector.onnx' || p.endsWith('.wasm')),
			'neither fetched from the network',
		).toEqual([]);
	});
}
